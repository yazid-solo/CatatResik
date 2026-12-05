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

const WAVE_DELAYS = ["0ms", "140ms", "280ms", "110ms", "230ms"];

/**
 * Tombol Rekam Suara + Bar Rekaman Tenang (`#0F766E`).
 * - Mengaktifkan `noiseSuppression`, `echoCancellation`, dan `autoGainControl`
 * - Deteksi otomatis codec lintas Android (`audio/webm`) & iOS (`audio/mp4`)
 * - Batas durasi 30 detik otomatis berhenti & mengirim rekaman
 * - Seluruh track mikrofon selalu dilepas bersih saat batal, selesai, atau unmount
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

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  const startingRef = useRef(false);
  const extensionRef = useRef("webm");

  const setRecordingState = useCallback(
    (next: boolean) => {
      setRecording(next);
      onRecordingChange?.(next);
    },
    [onRecordingChange],
  );

  const cleanupMedia = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    mediaRecorderRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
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
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          noiseSuppression: true,
          echoCancellation: true,
          autoGainControl: true,
        },
      });

      streamRef.current = stream;
      chunksRef.current = [];
      cancelledRef.current = false;
      extensionRef.current = codec.extension;

      const baseOptions: MediaRecorderOptions = codec.mimeType ? { mimeType: codec.mimeType } : {};
      let recorder: MediaRecorder;
      try {
        // 32 kbps mono sangat jernih untuk suara manusia & ~4x lebih kecil sehingga upload ke AI jauh lebih cepat.
        recorder = new MediaRecorder(stream, { ...baseOptions, audioBitsPerSecond: 32_000 });
      } catch {
        recorder = new MediaRecorder(stream, codec.mimeType ? baseOptions : undefined);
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
        if (blob.size > HARD_UPLOAD_MAX_BYTES) {
          onError("Rekaman suara terlalu panjang. Coba ucapkan lebih singkat dan jelas.");
          return;
        }
        onAudioReady(blob, `rekaman_${Date.now()}.${ext}`);
      };

      // Tanpa timeslice agar header kontainer audio (WebM/MP4 ftyp) utuh lintas Android & iOS Safari.
      recorder.start();
      setElapsedSeconds(0);
      setRecordingState(true);

      const startedAt = Date.now();
      timerRef.current = window.setInterval(() => {
        const sec = Math.floor((Date.now() - startedAt) / 1000);
        setElapsedSeconds(sec);
        if (sec >= MAX_AUDIO_DURATION_SECONDS) {
          stopRecording(false);
        }
      }, 250);
    } catch (err: unknown) {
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
            {WAVE_DELAYS.map((delay, i) => (
              <span
                key={i}
                style={{ animationDelay: delay }}
                className="voice-wave-bar h-5 w-1 rounded-full bg-[#FFFFFF]"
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
            <p className="mt-0.5 truncate text-[11px] text-[#FFFFFF]/85">Merekam...</p>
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
