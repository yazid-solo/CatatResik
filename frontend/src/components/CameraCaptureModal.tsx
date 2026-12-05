"use client";

import {
  AlertCircle,
  Camera,
  Check,
  Flashlight,
  ImagePlus,
  Loader2,
  RefreshCw,
  RotateCcw,
  SwitchCamera,
  X,
  ZoomIn,
} from "lucide-react";
import { motion } from "motion/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent,
} from "react";

import { formatFileSize } from "@/lib/format";
import {
  compressImageForUpload,
  compressPhotoBlobForUpload,
  compressVideoFrameForUpload,
  type CompressedImageResult,
} from "@/lib/media";
import { OVERLAY_TRANSITION, SPRING_SHEET } from "@/lib/motion-presets";

interface CameraCaptureModalProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  confirmLabel?: string;
  capturedHint?: string;
  onClose: () => void;
  onPhotoReady: (result: CompressedImageResult) => void;
}

/** Ekstensi aman untuk kemampuan kamera lanjutan pada browser modern (autofokus, lampu/torch, zoom). */
interface ExtendedVideoTrackCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
  focusMode?: string[];
  zoom?: { min: number; max: number; step?: number };
}

interface ExtendedVideoConstraintSet extends MediaTrackConstraintSet {
  torch?: boolean;
  focusMode?: string;
  zoom?: number;
}

interface ImageCaptureLike {
  takePhoto: () => Promise<Blob>;
}

/**
 * Modal Kamera Langsung (`getUserMedia`) berketajaman OCR untuk foto nota kertas, struk thermal,
 * dan bukti bayar QRIS:
 * - Menangkap resolusi tinggi (`1920x1440` ideal -> fallback otomatis) + autofokus berkelanjutan
 * - Memakai `ImageCapture.takePhoto()` bila didukung perangkat agar tulisan kecil jauh lebih tajam
 * - Menyediakan kontrol Lampu/Flash (`torch`), Zoom (`1x/1.5x/2x`), dan ketuk-untuk-fokus bila tersedia
 * - Menyediakan tombol sekunder `Galeri` untuk screenshot QRIS atau perangkat tanpa kamera
 */
export function CameraCaptureModal({
  open,
  title = "Kamera CatatResik",
  subtitle = "Arahkan dekat & lurus ke nota, struk belanja, atau bukti QRIS",
  confirmLabel = "Gunakan Foto",
  capturedHint = "siap dibaca otomatis",
  onClose,
  onPhotoReady,
}: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);
  const previewTimerRef = useRef<number | null>(null);
  const focusRingTimerRef = useRef<number | null>(null);
  const openRef = useRef(open);
  const uncommittedPreviewRef = useRef<string | null>(null);
  const facingModeRef = useRef<"environment" | "user">("environment");

  const [starting, setStarting] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [isFrontCamera, setIsFrontCamera] = useState(false);
  const [captured, setCaptured] = useState<CompressedImageResult | null>(null);
  const [previewZoomed, setPreviewZoomed] = useState(false);

  // Kemampuan optik kamera (tampil otomatis hanya bila hardware mendukung)
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomLevels, setZoomLevels] = useState<number[]>([]);
  const [activeZoom, setActiveZoom] = useState(1);
  const [focusSupported, setFocusSupported] = useState(false);
  const [focusPoint, setFocusPoint] = useState<{ x: number; y: number } | null>(null);

  openRef.current = open;

  const clearPreviewTimer = useCallback(() => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
  }, []);

  const clearFocusRingTimer = useCallback(() => {
    if (focusRingTimerRef.current !== null) {
      window.clearTimeout(focusRingTimerRef.current);
      focusRingTimerRef.current = null;
    }
  }, []);

  const stopCameraStream = useCallback(() => {
    clearPreviewTimer();
    clearFocusRingTimer();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
    setTorchSupported(false);
    setTorchOn(false);
    setZoomLevels([]);
    setActiveZoom(1);
    setFocusSupported(false);
    setFocusPoint(null);
  }, [clearFocusRingTimer, clearPreviewTimer]);

  const revokeUncommittedPreview = useCallback(() => {
    if (uncommittedPreviewRef.current) {
      URL.revokeObjectURL(uncommittedPreviewRef.current);
      uncommittedPreviewRef.current = null;
    }
  }, []);

  const startCamera = useCallback(
    async (opts?: { preferredDeviceId?: string; preferredFacing?: "environment" | "user" }) => {
      const seq = ++requestSeqRef.current;
      stopCameraStream();
      setCameraError(null);

      if (typeof window !== "undefined" && window.isSecureContext === false) {
        setCameraError(
          "Kamera langsung belum dapat dibuka pada tautan ini. Anda tetap dapat memilih foto dari Galeri.",
        );
        return;
      }

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        setCameraError(
          "Perangkat ini belum mendukung kamera langsung di sini. Gunakan tombol Galeri untuk memilih foto.",
        );
        return;
      }

      setStarting(true);

      const targetFacing = opts?.preferredFacing ?? facingModeRef.current;
      facingModeRef.current = targetFacing;

      // Minta resolusi tinggi (Full HD 4:3) agar tulisan struk kecil & angka pudar tertangkap tajam.
      const hdConstraint: MediaTrackConstraints = opts?.preferredDeviceId
        ? {
            deviceId: { exact: opts.preferredDeviceId },
            width: { ideal: 1920 },
            height: { ideal: 1440 },
          }
        : {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1920 },
            height: { ideal: 1440 },
          };

      const fallbackConstraint: MediaTrackConstraints = opts?.preferredDeviceId
        ? {
            deviceId: { exact: opts.preferredDeviceId },
            width: { ideal: 1280 },
            height: { ideal: 960 },
          }
        : {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1280 },
            height: { ideal: 960 },
          };

      let stream: MediaStream;
      try {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: hdConstraint,
            audio: false,
          });
        } catch (firstErr: unknown) {
          if (
            firstErr instanceof DOMException &&
            (firstErr.name === "OverconstrainedError" ||
              firstErr.name === "ConstraintNotSatisfiedError")
          ) {
            try {
              stream = await navigator.mediaDevices.getUserMedia({
                video: fallbackConstraint,
                audio: false,
              });
            } catch {
              stream = await navigator.mediaDevices.getUserMedia({
                video: true,
                audio: false,
              });
            }
          } else {
            throw firstErr;
          }
        }
      } catch (err: unknown) {
        if (seq !== requestSeqRef.current || !openRef.current) return;
        setStarting(false);

        if (err instanceof DOMException) {
          if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
            setCameraError(
              "Izin kamera belum aktif. Izinkan akses kamera di pengaturan perangkat Anda, lalu tekan Coba Lagi.",
            );
            return;
          }
          if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
            setCameraError(
              "Kamera tidak ditemukan pada perangkat ini. Pastikan kamera terpasang atau pilih foto dari Galeri.",
            );
            return;
          }
          if (err.name === "NotReadableError" || err.name === "TrackStartError") {
            setCameraError(
              "Kamera sedang digunakan oleh aplikasi lain. Tutup aplikasi tersebut lalu tekan Coba Lagi.",
            );
            return;
          }
        }
        setCameraError(
          "Tidak dapat mengakses kamera saat ini. Pastikan kamera aktif atau gunakan Galeri.",
        );
        return;
      }

      if (seq !== requestSeqRef.current || !openRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;

      const videoTrack = stream.getVideoTracks()[0];
      const settings = videoTrack?.getSettings?.();
      const detectedDeviceId = settings?.deviceId ?? null;
      const detectedFacing = settings?.facingMode;

      setActiveDeviceId(detectedDeviceId);
      setIsFrontCamera(detectedFacing === "user");

      // Deteksi & aktifkan autofokus kontinu, lampu (torch), dan zoom optik bila didukung perangkat.
      if (videoTrack && typeof videoTrack.getCapabilities === "function") {
        try {
          const caps = videoTrack.getCapabilities() as ExtendedVideoTrackCapabilities;
          const supportsTorch = Boolean(caps.torch);
          setTorchSupported(supportsTorch);

          const modes = Array.isArray(caps.focusMode) ? caps.focusMode : [];
          const hasAutoFocus = modes.includes("continuous") || modes.includes("single-shot");
          setFocusSupported(hasAutoFocus);

          if (modes.includes("continuous") && typeof videoTrack.applyConstraints === "function") {
            void videoTrack
              .applyConstraints({
                advanced: [{ focusMode: "continuous" } as ExtendedVideoConstraintSet],
              })
              .catch(() => {});
          }

          if (caps.zoom && typeof caps.zoom.max === "number" && caps.zoom.max >= 1.5) {
            const minZ = Math.max(1, caps.zoom.min || 1);
            const presets = [minZ, 1.5, 2].filter((z) => z <= caps.zoom!.max + 0.05);
            const deduped = Array.from(new Set(presets.map((z) => Number(z.toFixed(1)))));
            if (deduped.length > 1) {
              setZoomLevels(deduped);
              setActiveZoom(deduped[0]);
            }
          }
        } catch {
          // Abaikan pada browser yang tidak membuka getCapabilities().
        }
      }

      if (navigator.mediaDevices.enumerateDevices) {
        navigator.mediaDevices
          .enumerateDevices()
          .then((devices) => {
            if (seq !== requestSeqRef.current || !openRef.current) return;
            setVideoDevices(devices.filter((d) => d.kind === "videoinput"));
          })
          .catch(() => {});
      }

      const videoEl = videoRef.current;
      if (videoEl) {
        videoEl.srcObject = stream;
        try {
          await videoEl.play();
        } catch {
          // Beberapa browser menunggu event loadeddata/canplay sebelum play().
        }
        if (
          seq === requestSeqRef.current &&
          openRef.current &&
          videoEl.readyState >= 2 &&
          videoEl.videoWidth > 0 &&
          videoEl.videoHeight > 0
        ) {
          clearPreviewTimer();
          setCameraReady(true);
        } else if (seq === requestSeqRef.current && openRef.current) {
          clearPreviewTimer();
          previewTimerRef.current = window.setTimeout(() => {
            if (seq !== requestSeqRef.current || !openRef.current) return;
            const currentVideo = videoRef.current;
            if (currentVideo && currentVideo.videoWidth > 0 && currentVideo.videoHeight > 0) {
              setStarting(false);
              setCameraReady(true);
              return;
            }
            stopCameraStream();
            setStarting(false);
            setCameraError(
              "Pratinjau kamera membutuhkan waktu terlalu lama. Tekan Coba Lagi atau gunakan Galeri.",
            );
          }, 8_000);
        }
      }

      if (seq === requestSeqRef.current && openRef.current) {
        setStarting(false);
      }
    },
    [clearPreviewTimer, stopCameraStream],
  );

  // Mulai kamera otomatis ketika modal dibuka; hentikan bersih saat ditutup.
  useEffect(() => {
    if (!open) {
      requestSeqRef.current += 1;
      stopCameraStream();
      revokeUncommittedPreview();
      setCaptured(null);
      setPreviewZoomed(false);
      setCameraError(null);
      setStarting(false);
      setCapturing(false);
      return;
    }

    setCaptured(null);
    setPreviewZoomed(false);
    void startCamera({ preferredFacing: "environment" });

    return () => {
      requestSeqRef.current += 1;
      stopCameraStream();
      revokeUncommittedPreview();
    };
  }, [open, startCamera, stopCameraStream, revokeUncommittedPreview]);

  // Tutup dengan tombol Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !capturing) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, capturing, onClose]);

  const handleVideoLoaded = () => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (videoEl.paused) {
      void videoEl.play().catch(() => {});
    }
    if (videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      clearPreviewTimer();
      setStarting(false);
      setCameraReady(true);
    }
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported || typeof track.applyConstraints !== "function") return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as ExtendedVideoConstraintSet],
      });
      setTorchOn(next);
    } catch {
      // Abaikan bila hardware sementara menolak perubahan lampu.
    }
  };

  const handleSelectZoom = async (level: number) => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || typeof track.applyConstraints !== "function") return;
    try {
      await track.applyConstraints({
        advanced: [{ zoom: level } as ExtendedVideoConstraintSet],
      });
      setActiveZoom(level);
    } catch {
      // Abaikan bila tingkat zoom tidak diterima hardware.
    }
  };

  const handleTapToFocus = (event: MouseEvent<HTMLDivElement>) => {
    if (!cameraReady || cameraError || capturing) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.min(Math.max(event.clientX - rect.left, 24), rect.width - 24);
    const y = Math.min(Math.max(event.clientY - rect.top, 24), rect.height - 24);

    setFocusPoint({ x, y });
    clearFocusRingTimer();
    focusRingTimerRef.current = window.setTimeout(() => {
      setFocusPoint(null);
    }, 900);

    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !focusSupported || typeof track.applyConstraints !== "function") return;

    // Pancing ulang autofokus lensa agar tulisan kecil segera tajam.
    void track
      .applyConstraints({
        advanced: [{ focusMode: "single-shot" } as ExtendedVideoConstraintSet],
      })
      .then(() =>
        track.applyConstraints({
          advanced: [{ focusMode: "continuous" } as ExtendedVideoConstraintSet],
        }),
      )
      .catch(() => {});
  };

  const handleSwitchCamera = () => {
    if (starting || capturing) return;

    if (videoDevices.length > 1 && activeDeviceId) {
      const idx = videoDevices.findIndex((d) => d.deviceId === activeDeviceId);
      const nextDevice = videoDevices[(idx + 1) % videoDevices.length];
      if (nextDevice?.deviceId) {
        void startCamera({ preferredDeviceId: nextDevice.deviceId });
        return;
      }
    }

    const nextFacing = facingMode === "environment" ? "user" : "environment";
    facingModeRef.current = nextFacing;
    setFacingMode(nextFacing);
    void startCamera({ preferredFacing: nextFacing });
  };

  const handleSnapPhoto = async () => {
    if (!videoRef.current || capturing || starting || !cameraReady) return;
    setCapturing(true);
    setCameraError(null);

    try {
      let result: CompressedImageResult | null = null;
      const track = streamRef.current?.getVideoTracks()[0];

      // Prioritaskan `ImageCapture.takePhoto()` untuk tangkapan optik resolusi penuh (lebih tajam untuk teks kecil).
      const ImageCaptureCtor = (
        window as unknown as { ImageCapture?: new (t: MediaStreamTrack) => ImageCaptureLike }
      ).ImageCapture;

      if (track && typeof ImageCaptureCtor === "function" && !isFrontCamera) {
        try {
          const capturer = new ImageCaptureCtor(track);
          const stillBlob = await capturer.takePhoto();
          if (stillBlob && stillBlob.size > 0) {
            result = await compressPhotoBlobForUpload(stillBlob);
          }
        } catch {
          // Fallback mulus ke frame <video> resolusi tinggi bila hardware tidak mendukung takePhoto().
        }
      }

      if (!result) {
        result = await compressVideoFrameForUpload(videoRef.current);
      }

      revokeUncommittedPreview();
      uncommittedPreviewRef.current = result.previewUrl;
      stopCameraStream();
      setPreviewZoomed(false);
      setCaptured(result);
    } catch (err: unknown) {
      setCameraError(
        err instanceof Error ? err.message : "Gagal mengambil gambar dari kamera. Coba ulangi.",
      );
    } finally {
      setCapturing(false);
    }
  };

  const handleRetake = () => {
    revokeUncommittedPreview();
    setCaptured(null);
    setPreviewZoomed(false);
    void startCamera(
      activeDeviceId
        ? { preferredDeviceId: activeDeviceId }
        : { preferredFacing: facingMode },
    );
  };

  const handleUseCaptured = () => {
    if (!captured) return;
    uncommittedPreviewRef.current = null;
    const accepted = captured;
    setCaptured(null);
    setPreviewZoomed(false);
    onClose();
    onPhotoReady(accepted);
  };

  const handleGalleryFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setCapturing(true);
    setCameraError(null);
    try {
      const compressed = await compressImageForUpload(file);
      stopCameraStream();
      revokeUncommittedPreview();
      onClose();
      onPhotoReady(compressed);
    } catch (err: unknown) {
      setCameraError(
        err instanceof Error
          ? err.message
          : "Foto tidak dapat diproses. Pastikan Anda memilih gambar berformat JPG atau PNG.",
      );
    } finally {
      setCapturing(false);
    }
  };

  if (!open) return null;

  const canSwitchCamera = videoDevices.length > 1;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={OVERLAY_TRANSITION}
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#111827]/70 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Ambil foto nota atau bukti bayar dengan kamera"
      onClick={() => {
        if (!capturing) onClose();
      }}
    >
      <motion.div
        initial={{ opacity: 0, y: 26, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 18, scale: 0.98 }}
        transition={SPRING_SHEET}
        data-lenis-prevent
        className="flex max-h-[94dvh] w-full max-w-lg flex-col overflow-y-auto overscroll-contain rounded-t-[20px] border border-[#E5E7E2] bg-[#FFFFFF] shadow-2xl sm:rounded-[16px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Modal Kamera */}
        <div className="flex items-center justify-between gap-2 border-b border-[#E5E7E2] px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-[#111827] sm:text-base">
              {captured ? "Periksa Ketajaman Foto" : title}
            </h2>
            <p className="text-[11px] text-[#525B65]">
              {captured
                ? `Siap digunakan (${formatFileSize(captured.bytes)}) · pastikan tulisan kecil terbaca jelas`
                : subtitle}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {!captured && torchSupported && cameraReady && (
              <button
                type="button"
                disabled={starting || capturing}
                onClick={() => void handleToggleTorch()}
                aria-label={torchOn ? "Matikan lampu kamera" : "Nyalakan lampu kamera"}
                aria-pressed={torchOn}
                className={`press-feedback inline-flex h-11 items-center gap-1.5 rounded-[10px] border px-3 text-xs font-semibold transition-colors disabled:opacity-50 ${
                  torchOn
                    ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]"
                    : "border-[#E5E7E2] bg-[#FFFFFF] text-[#111827] hover:bg-[#F7F8F6]"
                }`}
              >
                <Flashlight className="h-4 w-4 text-[#0F766E]" />
                <span className="hidden sm:inline">{torchOn ? "Terang" : "Lampu"}</span>
              </button>
            )}

            {!captured && canSwitchCamera && (
              <button
                type="button"
                disabled={starting || capturing}
                onClick={handleSwitchCamera}
                aria-label="Ganti kamera depan atau belakang"
                className="press-feedback inline-flex h-11 items-center gap-1.5 rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-xs font-semibold text-[#111827] hover:bg-[#F7F8F6] disabled:opacity-50"
              >
                <SwitchCamera className="h-4 w-4 text-[#0F766E]" />
                <span className="hidden sm:inline">Ganti</span>
              </button>
            )}

            <button
              type="button"
              disabled={capturing}
              onClick={onClose}
              aria-label="Tutup kamera"
              className="flex h-11 w-11 items-center justify-center rounded-[10px] border border-[#E5E7E2] text-[#525B65] hover:bg-[#F7F8F6]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Area Viewfinder Live atau Pratinjau Hasil Jepretan */}
        <div className="relative bg-[#111827]">
          {captured ? (
            <div className="relative flex max-h-[60dvh] min-h-[280px] items-center justify-center overflow-auto bg-[#111827]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={captured.previewUrl}
                alt="Hasil foto kamera"
                onClick={() => setPreviewZoomed((prev) => !prev)}
                className={`cursor-zoom-in transition-transform duration-200 ${
                  previewZoomed
                    ? "w-[170%] max-w-none cursor-zoom-out object-contain"
                    : "max-h-[60dvh] w-full object-contain"
                }`}
              />
              <button
                type="button"
                onClick={() => setPreviewZoomed((prev) => !prev)}
                className="press-feedback absolute right-3 bottom-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#111827]/78 px-3 text-[11px] font-semibold text-[#FFFFFF] backdrop-blur-xs hover:bg-[#111827]"
              >
                <ZoomIn className="h-3.5 w-3.5" />
                <span>{previewZoomed ? "Kembali Normal" : "Perbesar Cek Tulisan"}</span>
              </button>
            </div>
          ) : (
            <div
              onClick={handleTapToFocus}
              className="relative flex aspect-[3/4] max-h-[58dvh] w-full items-center justify-center overflow-hidden bg-[#111827] sm:aspect-[4/3]"
            >
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                onLoadedMetadata={handleVideoLoaded}
                onLoadedData={handleVideoLoaded}
                onCanPlay={handleVideoLoaded}
                onPlaying={handleVideoLoaded}
                className={`h-full w-full object-cover ${
                  isFrontCamera ? "-scale-x-100" : ""
                } ${cameraReady && !cameraError ? "opacity-100" : "opacity-0"}`}
              />

              {/* Bingkai pandu nota agar tulisan kecil lurus & memenuhi area baca */}
              {cameraReady && !cameraError && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-4 rounded-[12px] border border-[#FFFFFF]/35 sm:inset-6"
                >
                  <div className="absolute -top-px -left-px h-5 w-5 rounded-tl-[12px] border-t-2 border-l-2 border-[#FFFFFF]" />
                  <div className="absolute -top-px -right-px h-5 w-5 rounded-tr-[12px] border-t-2 border-r-2 border-[#FFFFFF]" />
                  <div className="absolute -bottom-px -left-px h-5 w-5 rounded-bl-[12px] border-b-2 border-l-2 border-[#FFFFFF]" />
                  <div className="absolute -right-px -bottom-px h-5 w-5 rounded-br-[12px] border-r-2 border-b-2 border-[#FFFFFF]" />
                </div>
              )}

              {/* Cincin umpan balik ketuk-untuk-fokus */}
              {focusPoint && (
                <div
                  aria-hidden="true"
                  style={{ left: focusPoint.x - 24, top: focusPoint.y - 24 }}
                  className="pointer-events-none absolute h-12 w-12 rounded-full border-2 border-[#5EEAD4] shadow-[0_0_0_2px_rgba(15,118,110,0.35)]"
                />
              )}

              {/* Kontrol Zoom cepat (1x / 1.5x / 2x) bila kamera mendukung untuk membidik teks kecil */}
              {cameraReady && !cameraError && zoomLevels.length > 1 && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full bg-[#111827]/72 p-1 backdrop-blur-xs"
                >
                  {zoomLevels.map((lvl) => {
                    const active = Math.abs(activeZoom - lvl) < 0.08;
                    return (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => void handleSelectZoom(lvl)}
                        className={`min-h-[32px] min-w-[40px] rounded-full px-2.5 text-[11px] font-bold transition-colors ${
                          active
                            ? "bg-[#FFFFFF] text-[#0F766E]"
                            : "text-[#FFFFFF]/85 hover:text-[#FFFFFF]"
                        }`}
                      >
                        {lvl}x
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Panduan tipis ketuk fokus bila zoom tidak tampil */}
              {cameraReady && !cameraError && zoomLevels.length <= 1 && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-[#111827]/68 px-3 py-1 text-[11px] font-medium whitespace-nowrap text-[#FFFFFF]/90"
                >
                  {focusSupported
                    ? "Ketuk layar untuk fokus · dekatkan ke tulisan kecil"
                    : "Dekatkan kamera agar tulisan kecil terlihat tajam"}
                </div>
              )}

              {/* Loading saat kamera dinyalakan */}
              {(starting || !cameraReady) && !cameraError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[#111827] px-4 text-center text-xs font-medium text-[#FFFFFF]/85">
                  <Loader2 className="h-7 w-7 animate-spin text-[#F0FDFA]" />
                  <span>{starting ? "Menyalakan kamera..." : "Menyiapkan pratinjau..."}</span>
                </div>
              )}

              {/* State gagal kamera + tombol Coba Lagi & fallback Galeri */}
              {cameraError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#111827]/95 p-5 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#FEE2E2]/15 text-[#FCA5A5]">
                    <AlertCircle className="h-6 w-6" />
                  </div>
                  <p className="mt-3 max-w-sm text-xs leading-relaxed text-[#FFFFFF]">
                    {cameraError}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => void startCamera({ preferredFacing: facingMode })}
                      className="press-feedback inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] bg-[#0F766E] px-4 text-xs font-bold text-[#FFFFFF] hover:bg-[#115E59]"
                    >
                      <RefreshCw className="h-4 w-4" />
                      <span>Coba Lagi</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => galleryInputRef.current?.click()}
                      className="press-feedback inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-[#FFFFFF]/25 bg-[#FFFFFF]/10 px-4 text-xs font-semibold text-[#FFFFFF] hover:bg-[#FFFFFF]/20"
                    >
                      <ImagePlus className="h-4 w-4" />
                      <span>Pilih dari Galeri</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Input file tersembunyi khusus tombol Galeri / Screenshot QRIS */}
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={handleGalleryFileChange}
          className="sr-only"
          aria-label="Pilih foto atau screenshot dari galeri"
        />

        {/* Bar Kontrol Bawah (56px Primary Action, Thumb-Zone Friendly) */}
        <div className="border-t border-[#E5E7E2] bg-[#FFFFFF] px-4 py-3 pb-safe">
          {captured ? (
            <div className="grid grid-cols-12 gap-2.5">
              <button
                type="button"
                onClick={handleRetake}
                className="press-feedback col-span-5 inline-flex min-h-[56px] items-center justify-center gap-1.5 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-sm font-semibold text-[#111827] hover:bg-[#F7F8F6]"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Foto Ulang</span>
              </button>
              <button
                type="button"
                onClick={handleUseCaptured}
                className="press-feedback col-span-7 inline-flex min-h-[56px] items-center justify-center gap-2 rounded-[12px] bg-[#0F766E] px-4 text-sm font-bold text-[#FFFFFF] hover:bg-[#115E59]"
              >
                <Check className="h-5 w-5" />
                <span>{confirmLabel}</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={capturing}
                onClick={() => galleryInputRef.current?.click()}
                className="press-feedback inline-flex min-h-[56px] shrink-0 items-center justify-center gap-1.5 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3.5 text-xs font-semibold text-[#525B65] hover:bg-[#F7F8F6] hover:text-[#111827] disabled:opacity-50"
              >
                <ImagePlus className="h-4 w-4 text-[#0F766E]" />
                <span>Galeri</span>
              </button>

              <button
                type="button"
                disabled={starting || capturing || !cameraReady || Boolean(cameraError)}
                onClick={handleSnapPhoto}
                className="press-feedback inline-flex min-h-[56px] flex-1 items-center justify-center gap-2 rounded-[12px] bg-[#0F766E] px-4 text-sm font-bold text-[#FFFFFF] hover:bg-[#115E59] disabled:cursor-not-allowed disabled:opacity-55"
              >
                {capturing ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Camera className="h-5 w-5" />
                )}
                <span>{capturing ? "Memproses Foto..." : "Ambil Foto"}</span>
              </button>
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
