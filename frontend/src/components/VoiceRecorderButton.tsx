"use client";

import { Check, Mic, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { formatDuration } from "@/lib/format";
import {
  detectSupportedAudioCodec,
  HARD_UPLOAD_MAX_BYTES,
  MAX_AUDIO_DURATION_SECONDS,
} from "@/lib/media";

interface VoiceRecorderButtonProps {
  disabled?: boolean;
  onRecordingChange?: (recording: boolean) => void;
  onAudioReady: (blob: Blob, filename: string) => void;
  onError: (message: string) => void;
  className?: string;
}

const WAVE_WEIGHTS = [0.68, 0.94, 1.0, 0.88, 0.64];
const SILENCE_PEAK_RMS_THRESHOLD = 0.003;
const AMBIENT_NOISE_RMS_THRESHOLD = 0.085;

/**
 * Rantai penyaring suara Web Audio API khusus lingkungan meja kasir laundry yang ramai:
 * - High-pass 120 Hz: memangkas dengung rendah mesin cuci, pengering, kipas, dan jalan raya
 * - Presence peaking 2600 Hz (+3.5 dB): memperjelas konsonan & pelafalan angka/kode layanan
 * - Low-pass 7500 Hz: meredam desis tinggi setrika uap & kebisingan latar
 * - DynamicsCompressor: menjaga suara pembicara utama stabil tanpa kliping
 */
async function buildSpeechIsolationPipeline(
  rawStream: MediaStream,
  precreatedCtx: AudioContext | null,
): Promise<{
  recordStream: MediaStream;
  audioCtx: AudioContext;
  analyser: AnalyserNode;
} | null> {
  const audioCtx = precreatedCtx;
  if (!audioCtx) return null;

  try {
    if (typeof audioCtx.createMediaStreamDestination !== "function") {
      void audioCtx.close().catch(() => {});
      return null;
    }

    if (audioCtx.state === "suspended") {
      await audioCtx.resume();
    }
    if (audioCtx.state !== "running") {
      void audioCtx.close().catch(() => {});
      return null;
    }

    const source = audioCtx.createMediaStreamSource(rawStream);

    const highPass = audioCtx.createBiquadFilter();
    highPass.type = "highpass";
    highPass.frequency.value = 120;
    highPass.Q.value = 0.72;

    const voicePresence = audioCtx.createBiquadFilter();
    voicePresence.type = "peaking";
    voicePresence.frequency.value = 2600;
    voicePresence.Q.value = 1.0;
    voicePresence.gain.value = 3.5;

    const lowPass = audioCtx.createBiquadFilter();
    lowPass.type = "lowpass";
    lowPass.frequency.value = 7500;
    lowPass.Q.value = 0.72;

    const compressor = audioCtx.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.15;

    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.72;

    const destination = audioCtx.createMediaStreamDestination();

    source.connect(highPass);
    highPass.connect(voicePresence);
    voicePresence.connect(lowPass);
    lowPass.connect(compressor);
    compressor.connect(analyser);
    compressor.connect(destination);

    return { recordStream: destination.stream, audioCtx, analyser };
  } catch {
    void audioCtx.close().catch(() => {});
    return null;
  }
}

/**
 * Tombol Rekam Suara + Bar Rekaman Reaktif (`#0F766E`).
 * - Mengaktifkan `noiseSuppression`, `echoCancellation`, `autoGainControl` + filter isolasi vokal Web Audio
 * - Gelombang suara bergerak langsung mengikuti volume suara asli + peringatan halus saat sekitar sangat ramai
 * - Deteksi otomatis codec lintas Android (`audio/webm` 48 kbps) & iOS (`audio/mp4` 64 kbps)
 * - Batas durasi 30 detik otomatis berhenti & mengirim rekaman
 * - Seluruh track mikrofon & AudioContext selalu dilepas bersih saat batal, selesai, atau unmount
 */
export function VoiceRecorderButton({
  disabled = false,
  onRecordingChange,
  onAudioReady,
  onError,
  className = "",
}: VoiceRecorderButtonProps) {
  const [recording, setRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [noisyEnvironment, setNoisyEnvironment] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const meterRafRef = useRef<number | null>(null);
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const peakRmsRef = useRef(0);
  const analyserActiveRef = useRef(false);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  const startingRef = useRef(false);
  const mountedRef = useRef(true);
  const extensionRef = useRef("webm");

  const setRecordingState = useCallback(
    (next: boolean) => {
      setRecording(next);
      onRecordingChange?.(next);
    },
    [onRecordingChange],
  );

  const stopMeter = useCallback(() => {
    if (meterRafRef.current !== null) {
      window.cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    analyserRef.current = null;
    barRefs.current.forEach((el) => {
      if (el) el.style.transform = "scaleY(0.32)";
    });
  }, []);

  const cleanupMedia = useCallback(() => {
    stopMeter();
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      void ctx.close().catch(() => {});
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setNoisyEnvironment(false);
  }, [stopMeter]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelledRef.current = true;
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Abaikan error saat unmount
        }
      }
      cleanupMedia();
    };
  }, [cleanupMedia]);

  const startLiveMeter = useCallback((analyser: AnalyserNode) => {
    const sampleBuffer = new Uint8Array(analyser.fftSize);
    let highAmbientFrames = 0;
    let noisyFlagged = false;
    let phase = 0;

    const tick = () => {
      const activeAnalyser = analyserRef.current;
      if (!activeAnalyser) return;

      activeAnalyser.getByteTimeDomainData(sampleBuffer);
      let sumSquares = 0;
      for (let i = 0; i < sampleBuffer.length; i += 1) {
        const centered = (sampleBuffer[i] - 128) / 128;
        sumSquares += centered * centered;
      }
      const rms = Math.sqrt(sumSquares / sampleBuffer.length);
      if (rms > peakRmsRef.current) {
        peakRmsRef.current = rms;
      }

      // Deteksi kebisingan latar berkelanjutan (misal mesin pengering sangat dekat).
      if (rms > AMBIENT_NOISE_RMS_THRESHOLD) {
        highAmbientFrames += 1;
      } else if (highAmbientFrames > 0) {
        highAmbientFrames -= 1;
      }
      if (!noisyFlagged && highAmbientFrames > 42) {
        noisyFlagged = true;
        setNoisyEnvironment(true);
      }

      // Gerakkan 5 bilah gelombang mengikuti energi suara nyata tanpa memicu React re-render.
      phase += 0.22;
      const normalized = Math.min(1, rms * 6.5);
      for (let i = 0; i < WAVE_WEIGHTS.length; i += 1) {
        const bar = barRefs.current[i];
        if (!bar) continue;
        const ripple = 0.82 + 0.18 * Math.sin(phase + i * 1.15);
        const scale = Math.max(0.24, Math.min(1, 0.24 + normalized * WAVE_WEIGHTS[i] * ripple));
        bar.style.transform = `scaleY(${scale.toFixed(3)})`;
      }

      meterRafRef.current = window.requestAnimationFrame(tick);
    };

    meterRafRef.current = window.requestAnimationFrame(tick);
  }, []);

  const stopRecording = useCallback(
    (cancel: boolean) => {
      cancelledRef.current = cancel;
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.stop();
      } else {
        cleanupMedia();
        setRecordingState(false);
      }
    },
    [cleanupMedia, setRecordingState],
  );

  const startRecording = async () => {
    if (disabled || recording || startingRef.current) return;

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      onError(
        "Rekaman suara langsung belum dapat dibuka di perangkat ini. Pastikan koneksi aman dan izin mikrofon aktif.",
      );
      return;
    }

    const codec = detectSupportedAudioCodec();
    if (!codec) {
      onError("Perangkat ini belum mendukung fitur rekam suara langsung.");
      return;
    }

    startingRef.current = true;
    // Buat AudioContext sinkron di dalam ketukan pengguna agar iOS Safari mengizinkan status running.
    let precreatedCtx: AudioContext | null = null;
    try {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtxCtor) {
        precreatedCtx = new AudioCtxCtor();
      }
    } catch {
      precreatedCtx = null;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: { ideal: 48_000 },
          noiseSuppression: true,
          echoCancellation: true,
          autoGainControl: true,
        },
      });

      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        if (precreatedCtx) {
          void precreatedCtx.close().catch(() => {});
          precreatedCtx = null;
        }
        return;
      }

      streamRef.current = stream;
      chunksRef.current = [];
      cancelledRef.current = false;
      extensionRef.current = codec.extension;
      peakRmsRef.current = 0;
      analyserActiveRef.current = false;

      // Rantai DSP penyaring dengung mesin & penguat vokal (otomatis fallback ke stream asli bila tidak aktif).
      const dsp = await buildSpeechIsolationPipeline(stream, precreatedCtx);
      precreatedCtx = null;
      if (!mountedRef.current) {
        if (dsp) {
          void dsp.audioCtx.close().catch(() => {});
        }
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        return;
      }
      const streamToRecord = dsp ? dsp.recordStream : stream;
      if (dsp) {
        audioCtxRef.current = dsp.audioCtx;
        analyserRef.current = dsp.analyser;
        analyserActiveRef.current = true;
      }

      const targetBitrate = codec.mimeType.includes("mp4") ? 64_000 : 48_000;
      const baseOptions: MediaRecorderOptions = codec.mimeType ? { mimeType: codec.mimeType } : {};
      let recorder: MediaRecorder;
      try {
        // 48 kbps Opus / 64 kbps AAC menjaga konsonan & angka tetap jernih di ruang kasir yang bising (~60 KB / 10 dtk).
        recorder = new MediaRecorder(streamToRecord, {
          ...baseOptions,
          audioBitsPerSecond: targetBitrate,
        });
      } catch {
        recorder = new MediaRecorder(streamToRecord, codec.mimeType ? baseOptions : undefined);
      }
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        cleanupMedia();
        setRecordingState(false);
        onError("Terjadi gangguan saat merekam suara. Silakan coba lagi.");
      };

      recorder.onstop = () => {
        const wasCancelled = cancelledRef.current;
        const chunks = [...chunksRef.current];
        const peakRms = peakRmsRef.current;
        const hadAnalyser = analyserActiveRef.current;
        const recordedMime =
          recorder.mimeType || codec.mimeType || `audio/${extensionRef.current}`;
        const ext = recordedMime.includes("mp4")
          ? "m4a"
          : recordedMime.includes("ogg")
            ? "ogg"
            : extensionRef.current;

        cleanupMedia();
        setRecordingState(false);
        setElapsedSeconds(0);

        if (wasCancelled) return;

        const blob = new Blob(chunks, { type: recordedMime });
        if (blob.size < 1024) {
          onError("Rekaman suara terlalu singkat. Ucapkan pesanan sedikit lebih jelas.");
          return;
        }
        if (hadAnalyser && peakRms < SILENCE_PEAK_RMS_THRESHOLD) {
          onError(
            "Suara belum terdengar jelas. Dekatkan ke mikrofon lalu ucapkan pesanan dengan jelas.",
          );
          return;
        }
        if (blob.size > HARD_UPLOAD_MAX_BYTES) {
          onError("Rekaman suara terlalu panjang. Coba ucapkan lebih singkat dan jelas.");
          return;
        }
        onAudioReady(blob, `rekaman_${Date.now()}.${ext}`);
      };

      // Tanpa timeslice agar header kontainer audio (WebM/MP4 ftyp) utuh lintas Android & iOS Safari.
      recorder.start();
      setElapsedSeconds(0);
      setNoisyEnvironment(false);
      setRecordingState(true);

      if (dsp) {
        startLiveMeter(dsp.analyser);
      }

      const startedAt = Date.now();
      timerRef.current = window.setInterval(() => {
        const sec = Math.floor((Date.now() - startedAt) / 1000);
        setElapsedSeconds(sec);
        if (sec >= MAX_AUDIO_DURATION_SECONDS) {
          stopRecording(false);
        }
      }, 250);
    } catch (err: unknown) {
      if (precreatedCtx) {
        void precreatedCtx.close().catch(() => {});
        precreatedCtx = null;
      }
      cleanupMedia();
      setRecordingState(false);
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        onError(
          "Izin mikrofon belum aktif. Izinkan akses mikrofon di pengaturan perangkat Anda agar bisa mencatat lewat suara.",
        );
      } else if (err instanceof DOMException && err.name === "NotFoundError") {
        onError("Mikrofon tidak ditemukan pada perangkat ini.");
      } else {
        onError("Tidak dapat mengakses mikrofon. Pastikan tidak sedang dipakai aplikasi lain.");
      }
    } finally {
      startingRef.current = false;
    }
  };

  if (recording) {
    return (
      <div
        role="region"
        aria-label="Sedang merekam suara"
        className={`flex min-h-[56px] w-full items-center justify-between gap-1.5 rounded-[12px] bg-[#0F766E] px-2.5 py-2 text-[#FFFFFF] sm:gap-2 sm:px-3 ${className}`}
      >
        <button
          type="button"
          onClick={() => stopRecording(true)}
          aria-label="Batalkan rekaman"
          className="press-feedback inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[10px] bg-[#FFFFFF]/15 px-2.5 text-xs font-semibold text-[#FFFFFF] hover:bg-[#FFFFFF]/25 sm:px-3"
        >
          <X className="h-4 w-4" />
          <span>Batal</span>
        </button>

        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 shrink-0 items-center gap-0.5 sm:gap-1" aria-hidden="true">
            {WAVE_WEIGHTS.map((_, i) => (
              <span
                key={i}
                ref={(node) => {
                  barRefs.current[i] = node;
                }}
                style={{ transform: "scaleY(0.32)" }}
                className={`h-5 w-1 origin-center rounded-full bg-[#FFFFFF] transition-transform duration-75 ${
                  analyserActiveRef.current ? "" : "voice-wave-bar"
                }`}
              />
            ))}
          </div>
          <div className="min-w-0">
            <p className="num-tabular text-sm font-bold leading-none">
              {formatDuration(elapsedSeconds)}
              <span className="ml-1 hidden text-[11px] font-medium text-[#FFFFFF]/75 min-[380px]:inline">
                / 00:{MAX_AUDIO_DURATION_SECONDS}
              </span>
            </p>
            <p className="mt-0.5 truncate text-[11px] text-[#FFFFFF]/88">
              {noisyEnvironment ? "Sekitar ramai · dekatkan suara" : "Peredam bising aktif"}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => stopRecording(false)}
          className="press-feedback inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[10px] bg-[#FFFFFF] px-3 text-xs font-bold text-[#0F766E] hover:bg-[#F0FDFA] sm:px-3.5"
        >
          <Check className="h-4 w-4" />
          <span>Selesai</span>
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={startRecording}
      disabled={disabled}
      className={`press-feedback inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[12px] bg-[#0F766E] px-4 text-sm font-semibold text-[#FFFFFF] hover:bg-[#115E59] disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
    >
      <Mic className="h-5 w-5 shrink-0" />
      <span>Rekam Suara</span>
    </button>
  );
}
