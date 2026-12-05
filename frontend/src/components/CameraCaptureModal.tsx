"use client";

import {
  AlertCircle,
  Camera,
  Check,
  ImagePlus,
  Loader2,
  RefreshCw,
  RotateCcw,
  SwitchCamera,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";

import { formatFileSize } from "@/lib/format";
import {
  compressImageForUpload,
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

/**
 * Modal Kamera Langsung (`getUserMedia`) untuk mengambil foto nota, struk bahan, atau bukti bayar.
 * - Langsung membuka pratinjau kamera (belakang pada HP, webcam pada laptop/desktop)
 * - Mengambil frame langsung lewat `<canvas>` dan mengompres ke JPEG `< 500 KB`
 * - Menyediakan tombol pindah kamera bila perangkat memiliki >1 kamera
 * - Menyediakan tombol sekunder `Galeri` khusus untuk memilih screenshot QRIS atau fallback bila perangkat tanpa kamera
 */
export function CameraCaptureModal({
  open,
  title = "Kamera CatatResik",
  subtitle = "Arahkan kamera ke nota kertas, struk belanja, atau bukti QRIS",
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

  openRef.current = open;

  const clearPreviewTimer = useCallback(() => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
  }, []);

  const stopCameraStream = useCallback(() => {
    clearPreviewTimer();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, [clearPreviewTimer]);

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
      const primaryVideoConstraint: MediaTrackConstraints = opts?.preferredDeviceId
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
            video: primaryVideoConstraint,
            audio: false,
          });
        } catch (firstErr: unknown) {
          if (
            firstErr instanceof DOMException &&
            (firstErr.name === "OverconstrainedError" ||
              firstErr.name === "ConstraintNotSatisfiedError")
          ) {
            stream = await navigator.mediaDevices.getUserMedia({
              video: true,
              audio: false,
            });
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

      // Jika modal ditutup atau permintaan baru sudah dimulai saat menunggu izin, hentikan stream segera.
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

      if (navigator.mediaDevices.enumerateDevices) {
        navigator.mediaDevices
          .enumerateDevices()
          .then((devices) => {
            if (seq !== requestSeqRef.current || !openRef.current) return;
            setVideoDevices(devices.filter((d) => d.kind === "videoinput"));
          })
          .catch(() => {
            // Abaikan error enumerateDevices pada browser yang membatasinya.
          });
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
      setCameraError(null);
      setStarting(false);
      setCapturing(false);
      return;
    }

    setCaptured(null);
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
      const result = await compressVideoFrameForUpload(videoRef.current);
      revokeUncommittedPreview();
      uncommittedPreviewRef.current = result.previewUrl;
      stopCameraStream();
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
    void startCamera(
      activeDeviceId
        ? { preferredDeviceId: activeDeviceId }
        : { preferredFacing: facingMode },
    );
  };

  const handleUseCaptured = () => {
    if (!captured) return;
    // Pindahkan kepemilikan previewUrl ke DashboardProvider agar tidak ikut ter-revoke saat modal tutup.
    uncommittedPreviewRef.current = null;
    const accepted = captured;
    setCaptured(null);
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
              {captured ? "Periksa Hasil Foto" : title}
            </h2>
            <p className="text-[11px] text-[#525B65]">
              {captured
                ? `Siap digunakan (${formatFileSize(captured.bytes)}) · ${capturedHint}`
                : subtitle}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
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
            <div className="flex max-h-[60dvh] min-h-[280px] items-center justify-center bg-[#111827]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={captured.previewUrl}
                alt="Hasil foto kamera"
                className="max-h-[60dvh] w-full object-contain"
              />
            </div>
          ) : (
            <div className="relative flex aspect-[4/3] max-h-[58dvh] w-full items-center justify-center overflow-hidden bg-[#111827]">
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

              {/* Bingkai pandu nota agar mudah dibidik */}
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
