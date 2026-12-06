"use client";

import {
  AlertCircle,
  Camera,
  Check,
  ImagePlus,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sun,
  SwitchCamera,
  X,
  Zap,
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

/** Ekstensi aman untuk kemampuan kamera lanjutan pada browser modern (autofokus, senter LED, zoom, exposure). */
interface ExtendedVideoTrackCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
  focusMode?: string[];
  zoom?: { min: number; max: number; step?: number };
  exposureCompensation?: { min: number; max: number; step?: number };
  brightness?: { min: number; max: number; step?: number };
}

interface ExtendedVideoTrackSettings extends MediaTrackSettings {
  torch?: boolean;
}

interface ExtendedVideoConstraintSet extends MediaTrackConstraintSet {
  torch?: boolean;
  focusMode?: string;
  zoom?: number;
  exposureCompensation?: number;
  brightness?: number;
}

interface PhotoCapabilitiesLike {
  fillLightMode?: string[];
}

interface ImageCaptureLike {
  takePhoto: (settings?: { fillLightMode?: "auto" | "off" | "flash" }) => Promise<Blob>;
  getPhotoCapabilities?: () => Promise<PhotoCapabilitiesLike>;
}

const UNIVERSAL_ZOOM_LEVELS = [1, 1.5, 2] as const;

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function tryApplyTorchConstraint(track: MediaStreamTrack, enabled: boolean): Promise<boolean> {
  if (typeof track.applyConstraints !== "function") return false;
  const verifyApplied = (): boolean => {
    const settings = track.getSettings?.() as ExtendedVideoTrackSettings | undefined;
    if (typeof settings?.torch === "boolean") {
      return settings.torch === enabled;
    }
    const caps = track.getCapabilities?.() as ExtendedVideoTrackCapabilities | undefined;
    return Boolean(caps?.torch);
  };

  try {
    await track.applyConstraints({
      advanced: [{ torch: enabled } as ExtendedVideoConstraintSet],
    });
    if (verifyApplied()) return true;
  } catch {
    // Coba format constraint langsung sebagai cadangan.
  }

  try {
    await track.applyConstraints({ torch: enabled } as ExtendedVideoConstraintSet);
    return verifyApplied();
  } catch {
    return false;
  }
}

/**
 * Modal Kamera Langsung (`getUserMedia`) yang responsif & konsisten di HP (Android/iOS) maupun Desktop:
 * - **Balik Kamera 1-Klik**: di HP langsung membalik kamera belakang <-> depan lewat `facingMode`
 *   tanpa berputar melewati lensa zoom/telephoto/macro tambahan.
 * - **Flash Fisik + Screen-Flash Adaptif**:
 *   - Pada kamera belakang HP: menyalakan LED flash fisik (`torch`) atau shutter flash (`fillLightMode: "flash"`).
 *   - Pada kamera depan HP / laptop: menyalakan cahaya layar terang (front screen-flash) + pencerah foto nota.
 * - **Zoom Universal (`1x / 1.5x / 2x`)**: otomatis memakai zoom optik hardware atau crop zoom digital 1:1.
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
  const capabilitiesSyncedRef = useRef(false);

  // Kapabilitas hardware kamera aktif
  const hwZoomRangeRef = useRef<{ min: number; max: number } | null>(null);
  const hwExposureRangeRef = useRef<{ min: number; max: number } | null>(null);
  const hwBrightnessRangeRef = useRef<{ min: number; max: number } | null>(null);
  const shutterFlashSupportedRef = useRef(false);

  const [starting, setStarting] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [isFrontCamera, setIsFrontCamera] = useState(false);
  const [isTouchDevice, setIsTouchDevice] = useState(false);
  const [captured, setCaptured] = useState<CompressedImageResult | null>(null);
  const [previewZoomed, setPreviewZoomed] = useState(false);

  // Kontrol Flash/Terang & Zoom lintas perangkat
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchEngaged, setTorchEngaged] = useState(false);
  const [lightActive, setLightActive] = useState(false);
  const [flashNotice, setFlashNotice] = useState<string | null>(null);
  const [activeZoom, setActiveZoom] = useState<number>(1);
  const [usingHardwareZoom, setUsingHardwareZoom] = useState(false);
  const [focusSupported, setFocusSupported] = useState(false);
  const [focusPoint, setFocusPoint] = useState<{ x: number; y: number } | null>(null);

  openRef.current = open;

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    setIsTouchDevice(window.matchMedia("(pointer: coarse)").matches);
  }, []);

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
    capabilitiesSyncedRef.current = false;
    hwZoomRangeRef.current = null;
    hwExposureRangeRef.current = null;
    hwBrightnessRangeRef.current = null;
    shutterFlashSupportedRef.current = false;
    setCameraReady(false);
    setTorchSupported(false);
    setTorchEngaged(false);
    setLightActive(false);
    setFlashNotice(null);
    setActiveZoom(1);
    setUsingHardwareZoom(false);
    setFocusSupported(false);
    setFocusPoint(null);
  }, [clearFocusRingTimer, clearPreviewTimer]);

  const revokeUncommittedPreview = useCallback(() => {
    if (uncommittedPreviewRef.current) {
      URL.revokeObjectURL(uncommittedPreviewRef.current);
      uncommittedPreviewRef.current = null;
    }
  }, []);

  /**
   * Deteksi kapabilitas kamera dari track aktif (LED torch, ImageCapture shutter flash, zoom, fokus, exposure).
   */
  const inspectTrackCapabilities = useCallback((videoTrack: MediaStreamTrack | undefined) => {
    if (!videoTrack) return;

    // 1. Cek dukungan shutter flash via ImageCapture.getPhotoCapabilities() (sering tersedia di Samsung/Android)
    const ImageCaptureCtor = (
      window as unknown as { ImageCapture?: new (t: MediaStreamTrack) => ImageCaptureLike }
    ).ImageCapture;
    if (typeof ImageCaptureCtor === "function") {
      try {
        const capturer = new ImageCaptureCtor(videoTrack);
        if (typeof capturer.getPhotoCapabilities === "function") {
          void capturer
            .getPhotoCapabilities()
            .then((photoCaps) => {
              if (Array.isArray(photoCaps?.fillLightMode) && photoCaps.fillLightMode.includes("flash")) {
                shutterFlashSupportedRef.current = true;
              }
            })
            .catch(() => {});
        }
      } catch {
        // Abaikan bila ImageCapture tidak mendukung track ini.
      }
    }

    // 2. Cek kapabilitas track standar (torch, focusMode, zoom, exposure)
    if (typeof videoTrack.getCapabilities !== "function") return;
    try {
      const caps = videoTrack.getCapabilities() as ExtendedVideoTrackCapabilities;

      if (caps.torch) {
        setTorchSupported(true);
      }

      const modes = Array.isArray(caps.focusMode) ? caps.focusMode : [];
      if (modes.includes("continuous") || modes.includes("single-shot")) {
        setFocusSupported(true);
      }

      if (modes.includes("continuous") && typeof videoTrack.applyConstraints === "function") {
        void videoTrack
          .applyConstraints({
            advanced: [{ focusMode: "continuous" } as ExtendedVideoConstraintSet],
          })
          .catch(() => {});
      }

      if (
        caps.zoom &&
        typeof caps.zoom.min === "number" &&
        typeof caps.zoom.max === "number" &&
        caps.zoom.max >= 1.4
      ) {
        hwZoomRangeRef.current = { min: caps.zoom.min, max: caps.zoom.max };
      }

      if (
        caps.exposureCompensation &&
        typeof caps.exposureCompensation.min === "number" &&
        typeof caps.exposureCompensation.max === "number" &&
        caps.exposureCompensation.max > 0
      ) {
        hwExposureRangeRef.current = {
          min: caps.exposureCompensation.min,
          max: caps.exposureCompensation.max,
        };
      }

      if (
        caps.brightness &&
        typeof caps.brightness.min === "number" &&
        typeof caps.brightness.max === "number" &&
        caps.brightness.max > caps.brightness.min
      ) {
        hwBrightnessRangeRef.current = {
          min: caps.brightness.min,
          max: caps.brightness.max,
        };
      }
    } catch {
      // Abaikan pada browser yang membatasi getCapabilities().
    }
  }, []);

  const startCamera = useCallback(
    async (opts?: {
      preferredDeviceId?: string;
      preferredFacing?: "environment" | "user";
      exactFacing?: boolean;
      delayReleaseMs?: number;
    }) => {
      const seq = ++requestSeqRef.current;
      const hadActiveStream = Boolean(streamRef.current);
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

      // Beri jeda singkat saat ganti kamera di Android agar driver Camera2 melepas sensor sebelumnya dengan bersih.
      if (hadActiveStream && opts?.delayReleaseMs) {
        await waitMs(opts.delayReleaseMs);
        if (seq !== requestSeqRef.current || !openRef.current) return;
      }

      const targetFacing = opts?.preferredFacing ?? facingModeRef.current;
      facingModeRef.current = targetFacing;
      setFacingMode(targetFacing);

      const facingConstraint = opts?.exactFacing
        ? { exact: targetFacing }
        : { ideal: targetFacing };

      const hdConstraint: MediaTrackConstraints = opts?.preferredDeviceId
        ? {
            deviceId: { exact: opts.preferredDeviceId },
            width: { ideal: 1920 },
            height: { ideal: 1440 },
          }
        : {
            facingMode: facingConstraint,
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

      const resolvedIsFront =
        detectedFacing === "user"
          ? true
          : detectedFacing === "environment"
            ? false
            : targetFacing === "user";

      setActiveDeviceId(detectedDeviceId);
      setIsFrontCamera(resolvedIsFront);
      facingModeRef.current = resolvedIsFront ? "user" : "environment";
      setFacingMode(resolvedIsFront ? "user" : "environment");
      inspectTrackCapabilities(videoTrack);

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
          inspectTrackCapabilities(videoTrack);
          capabilitiesSyncedRef.current = true;
          setCameraReady(true);
        } else if (seq === requestSeqRef.current && openRef.current) {
          clearPreviewTimer();
          previewTimerRef.current = window.setTimeout(() => {
            if (seq !== requestSeqRef.current || !openRef.current) return;
            const currentVideo = videoRef.current;
            if (currentVideo && currentVideo.videoWidth > 0 && currentVideo.videoHeight > 0) {
              setStarting(false);
              inspectTrackCapabilities(videoTrack);
              capabilitiesSyncedRef.current = true;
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
    [clearPreviewTimer, inspectTrackCapabilities, stopCameraStream],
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
      if (!capabilitiesSyncedRef.current) {
        capabilitiesSyncedRef.current = true;
        inspectTrackCapabilities(streamRef.current?.getVideoTracks()[0]);
      }
    }
  };

  /**
   * Tombol Flash / Terang Adaptif:
   * - Pada kamera belakang HP: SELALU mencoba menyalakan LED flash fisik (`torch`), atau mengaktifkan
   *   shutter flash (`fillLightMode: "flash"`) saat menjepret; sekaligus menaikkan exposure bila perlu.
   * - Pada kamera depan HP / webcam laptop: menyalakan cahaya layar terang (front screen-flash)
   *   + exposure hardware + pencerah foto nota.
   */
  const handleToggleLight = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    const next = !lightActive;
    setFlashNotice(null);

    // 1. Pada kamera belakang (atau perangkat yang melaporkan torch): selalu coba LED flash fisik dulu!
    if (track && (!isFrontCamera || torchSupported)) {
      const torchOk = await tryApplyTorchConstraint(track, next);
      if (torchOk) {
        setTorchSupported(true);
        setTorchEngaged(next);
        setLightActive(next);
        return;
      }
    }

    setTorchEngaged(false);

    // 2. Naikkan exposure/brightness kamera hardware jika tersedia
    if (track && typeof track.applyConstraints === "function") {
      const expRange = hwExposureRangeRef.current;
      const brRange = hwBrightnessRangeRef.current;
      if (expRange) {
        const targetExp = next ? Math.min(expRange.max, expRange.max * 0.55) : 0;
        void track
          .applyConstraints({
            advanced: [{ exposureCompensation: targetExp } as ExtendedVideoConstraintSet],
          })
          .catch(() => {});
      } else if (brRange) {
        const mid = (brRange.min + brRange.max) / 2;
        const targetBr = next ? Math.min(brRange.max, mid + (brRange.max - mid) * 0.45) : mid;
        void track
          .applyConstraints({
            advanced: [{ brightness: targetBr } as ExtendedVideoConstraintSet],
          })
          .catch(() => {});
      }
    }

    if (next && !isFrontCamera && isTouchDevice) {
      setFlashNotice(
        shutterFlashSupportedRef.current
          ? "Flash akan menyala saat tombol Ambil Foto ditekan"
          : "Mode terang aktif · bantu pencahayaan otomatis",
      );
    }

    setLightActive(next);
  };

  /**
   * Zoom Universal (`1x / 1.5x / 2x`):
   * - Memakai zoom optik hardware bila lensa mendukung level tersebut;
   * - Otomatis beralih ke zoom digital presisi (pratinjau + crop foto identik 1:1) pada perangkat lain.
   */
  const handleSelectZoom = async (level: number) => {
    const track = streamRef.current?.getVideoTracks()[0];
    const hwRange = hwZoomRangeRef.current;

    if (hwRange && level <= hwRange.max + 0.05 && track && typeof track.applyConstraints === "function") {
      const clampedHw = Math.max(hwRange.min, Math.min(hwRange.max, level));
      try {
        await track.applyConstraints({
          advanced: [{ zoom: clampedHw } as ExtendedVideoConstraintSet],
        });
        setUsingHardwareZoom(true);
        setActiveZoom(level);
        return;
      } catch {
        // Fallback mulus ke zoom digital bila hardware menolak angka zoom tersebut.
      }
    }

    if (hwRange && usingHardwareZoom && track && typeof track.applyConstraints === "function") {
      void track
        .applyConstraints({
          advanced: [{ zoom: Math.max(1, hwRange.min) } as ExtendedVideoConstraintSet],
        })
        .catch(() => {});
    }

    setUsingHardwareZoom(false);
    setActiveZoom(level);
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

  /**
   * Balik Kamera 1-Klik:
   * - Di HP / Tablet (layar sentuh): LANGSUNG balik arah belakang <-> depan lewat `facingMode` (1 klik!),
   *   tidak pernah berputar melewati lensa telephoto/macro/ultrawide tambahan.
   * - Di Laptop / Desktop dengan >1 webcam USB: berpindah antar perangkat webcam.
   */
  const handleSwitchCamera = () => {
    if (starting || capturing) return;

    if (isTouchDevice) {
      const nextFacing: "environment" | "user" = isFrontCamera ? "environment" : "user";
      void startCamera({
        preferredFacing: nextFacing,
        exactFacing: true,
        delayReleaseMs: 120,
      });
      return;
    }

    if (videoDevices.length > 1 && activeDeviceId) {
      const idx = videoDevices.findIndex((d) => d.deviceId === activeDeviceId);
      const nextDevice = videoDevices[(idx + 1) % videoDevices.length];
      if (nextDevice?.deviceId) {
        void startCamera({ preferredDeviceId: nextDevice.deviceId, delayReleaseMs: 100 });
        return;
      }
    }

    const nextFacing: "environment" | "user" = facingMode === "environment" ? "user" : "environment";
    void startCamera({
      preferredFacing: nextFacing,
      exactFacing: true,
      delayReleaseMs: 100,
    });
  };

  const handleSnapPhoto = async () => {
    if (!videoRef.current || capturing || starting || !cameraReady) return;
    setCapturing(true);
    setCameraError(null);

    const digitalZoomFactor = !usingHardwareZoom && activeZoom > 1 ? activeZoom : 1;
    // Terapkan pencerah software LUT saat Mode Terang aktif dan LED fisik tidak menyala.
    const softwareBrighten = lightActive && !torchEngaged;
    const captureOpts = {
      digitalZoom: digitalZoomFactor,
      brighten: softwareBrighten,
    };

    try {
      let result: CompressedImageResult | null = null;
      const track = streamRef.current?.getVideoTracks()[0];

      const ImageCaptureCtor = (
        window as unknown as { ImageCapture?: new (t: MediaStreamTrack) => ImageCaptureLike }
      ).ImageCapture;

      if (track && typeof ImageCaptureCtor === "function" && !isFrontCamera) {
        try {
          const capturer = new ImageCaptureCtor(track);
          // Jika LED senter sudah aktif, tangkap langsung; jika belum dan Flash dipilih, picu shutter flash LED!
          const photoSettings =
            lightActive && !torchEngaged && shutterFlashSupportedRef.current
              ? { fillLightMode: "flash" as const }
              : undefined;
          const stillBlob = photoSettings
            ? await capturer.takePhoto(photoSettings)
            : await capturer.takePhoto();
          if (stillBlob && stillBlob.size > 0) {
            result = await compressPhotoBlobForUpload(stillBlob, undefined, {
              digitalZoom: digitalZoomFactor,
              brighten: photoSettings ? false : softwareBrighten,
            });
          }
        } catch {
          // Fallback mulus ke frame <video> resolusi tinggi bila hardware tidak mendukung takePhoto().
        }
      }

      if (!result) {
        result = await compressVideoFrameForUpload(videoRef.current, undefined, captureOpts);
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
      isTouchDevice
        ? { preferredFacing: facingModeRef.current, exactFacing: true }
        : activeDeviceId
          ? { preferredDeviceId: activeDeviceId }
          : { preferredFacing: facingModeRef.current },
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

  const canSwitchCamera = isTouchDevice || videoDevices.length > 1;
  const previewDigitalScale = !usingHardwareZoom ? activeZoom : 1;
  // Cahaya layar putih (screen-flash) HANYA dipakai saat kamera depan (selfie) atau laptop,
  // BUKAN saat kamera belakang HP (karena layar tidak menghadap ke objek nota).
  const screenFlashOverlay = lightActive && !torchEngaged && (isFrontCamera || !isTouchDevice);
  const softwareBrightenPreview = lightActive && !torchEngaged;
  const isRearFlashMode = isTouchDevice && !isFrontCamera;

  const videoTransform =
    isFrontCamera && previewDigitalScale > 1
      ? `scaleX(-1) scale(${previewDigitalScale})`
      : isFrontCamera
        ? "scaleX(-1)"
        : previewDigitalScale > 1
          ? `scale(${previewDigitalScale})`
          : undefined;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={OVERLAY_TRANSITION}
      className={`fixed inset-0 z-50 flex items-end justify-center p-0 transition-colors duration-200 sm:items-center sm:p-4 ${
        screenFlashOverlay && !captured ? "bg-[#FFFFFF]/95" : "bg-[#111827]/70"
      }`}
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
        className={`flex max-h-[94dvh] w-full max-w-lg flex-col overflow-y-auto overscroll-contain rounded-t-[20px] border bg-[#FFFFFF] shadow-2xl transition-shadow duration-200 sm:rounded-[16px] ${
          screenFlashOverlay && !captured
            ? "border-[#FFFFFF] shadow-[0_0_80px_24px_rgba(255,255,255,0.95)]"
            : "border-[#E5E7E2]"
        }`}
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
                ? `Siap digunakan (${formatFileSize(captured.bytes)}) · ${capturedHint}`
                : subtitle}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* Tombol Flash (Kamera Belakang HP: LED fisik / Shutter Flash) atau Terang (Kamera Depan / Laptop: Screen-Flash) */}
            {!captured && cameraReady && !cameraError && (
              <button
                type="button"
                disabled={starting || capturing}
                onClick={() => void handleToggleLight()}
                aria-label={
                  isRearFlashMode
                    ? lightActive
                      ? "Matikan flash kamera"
                      : "Nyalakan flash kamera"
                    : lightActive
                      ? "Matikan lampu layar terang"
                      : "Nyalakan lampu layar terang"
                }
                aria-pressed={lightActive}
                className={`press-feedback inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-[10px] border px-3 text-xs font-semibold transition-colors disabled:opacity-50 ${
                  lightActive
                    ? "border-[#0F766E] bg-[#0F766E] text-[#FFFFFF]"
                    : "border-[#E5E7E2] bg-[#FFFFFF] text-[#111827] hover:bg-[#F7F8F6]"
                }`}
              >
                {isRearFlashMode ? (
                  <Zap
                    className={`h-4 w-4 ${lightActive ? "fill-[#FFFFFF] text-[#FFFFFF]" : "text-[#0F766E]"}`}
                  />
                ) : (
                  <Sun
                    className={`h-4 w-4 ${lightActive ? "text-[#FFFFFF]" : "text-[#0F766E]"}`}
                  />
                )}
                <span>
                  {isRearFlashMode
                    ? lightActive
                      ? "Flash ON"
                      : "Flash"
                    : lightActive
                      ? "Terang ON"
                      : "Terang"}
                </span>
              </button>
            )}

            {/* Tombol Balik Kamera 1-Klik (Belakang <-> Depan langsung tanpa berputar ke lensa zoom) */}
            {!captured && canSwitchCamera && !cameraError && (
              <button
                type="button"
                disabled={starting || capturing}
                onClick={handleSwitchCamera}
                aria-label={isFrontCamera ? "Pindah ke kamera belakang" : "Pindah ke kamera depan"}
                className="press-feedback inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-xs font-semibold text-[#111827] hover:bg-[#F7F8F6] disabled:opacity-50"
              >
                <SwitchCamera className="h-4 w-4 text-[#0F766E]" />
                <span className="hidden sm:inline">Balik</span>
              </button>
            )}

            <button
              type="button"
              disabled={capturing}
              onClick={onClose}
              aria-label="Tutup kamera"
              className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-[10px] border border-[#E5E7E2] text-[#525B65] hover:bg-[#F7F8F6]"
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
                className="press-feedback absolute right-3 bottom-3 inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-full bg-[#111827]/78 px-3 text-[11px] font-semibold text-[#FFFFFF] backdrop-blur-xs hover:bg-[#111827]"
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
                style={{
                  transform: videoTransform,
                  filter: softwareBrightenPreview ? "brightness(1.2) contrast(1.1)" : undefined,
                }}
                className={`h-full w-full object-cover transition-transform duration-200 ease-out ${
                  cameraReady && !cameraError ? "opacity-100" : "opacity-0"
                }`}
              />

              {/* Bingkai pandu nota + ring cahaya lembut khusus saat front screen-flash aktif */}
              {cameraReady && !cameraError && (
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-4 rounded-[12px] sm:inset-6 ${
                    screenFlashOverlay
                      ? "border-4 border-[#FFFFFF] shadow-[inset_0_0_24px_rgba(255,255,255,0.65)]"
                      : "border border-[#FFFFFF]/35"
                  }`}
                >
                  <div className="absolute -top-px -left-px h-5 w-5 rounded-tl-[12px] border-t-2 border-l-2 border-[#FFFFFF]" />
                  <div className="absolute -top-px -right-px h-5 w-5 rounded-tr-[12px] border-t-2 border-r-2 border-[#FFFFFF]" />
                  <div className="absolute -bottom-px -left-px h-5 w-5 rounded-bl-[12px] border-b-2 border-l-2 border-[#FFFFFF]" />
                  <div className="absolute -right-px -bottom-px h-5 w-5 rounded-br-[12px] border-r-2 border-b-2 border-[#FFFFFF]" />
                </div>
              )}

              {/* Info singkat status flash kamera belakang bila hanya mendukung shutter flash / pencerah */}
              {cameraReady && !cameraError && flashNotice && (
                <div className="pointer-events-none absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-[#111827]/76 px-3 py-1 text-[11px] font-medium whitespace-nowrap text-[#FFFFFF]">
                  {flashNotice}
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

              {/* Kontrol Zoom Universal (1x / 1.5x / 2x) — selalu tersedia & berfungsi di semua perangkat */}
              {cameraReady && !cameraError && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  role="group"
                  aria-label="Atur pembesaran kamera"
                  className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full bg-[#111827]/74 p-1 backdrop-blur-xs"
                >
                  {UNIVERSAL_ZOOM_LEVELS.map((lvl) => {
                    const active = Math.abs(activeZoom - lvl) < 0.08;
                    return (
                      <button
                        key={lvl}
                        type="button"
                        aria-pressed={active}
                        onClick={() => void handleSelectZoom(lvl)}
                        className={`min-h-[32px] min-w-[44px] cursor-pointer rounded-full px-2.5 text-[11px] font-bold transition-colors ${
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
                      className="press-feedback inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[12px] bg-[#0F766E] px-4 text-xs font-bold text-[#FFFFFF] hover:bg-[#115E59]"
                    >
                      <RefreshCw className="h-4 w-4" />
                      <span>Coba Lagi</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => galleryInputRef.current?.click()}
                      className="press-feedback inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[12px] border border-[#FFFFFF]/25 bg-[#FFFFFF]/10 px-4 text-xs font-semibold text-[#FFFFFF] hover:bg-[#FFFFFF]/20"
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
                className="press-feedback col-span-5 inline-flex min-h-[56px] cursor-pointer items-center justify-center gap-1.5 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-sm font-semibold text-[#111827] hover:bg-[#F7F8F6]"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Foto Ulang</span>
              </button>
              <button
                type="button"
                onClick={handleUseCaptured}
                className="press-feedback col-span-7 inline-flex min-h-[56px] cursor-pointer items-center justify-center gap-2 rounded-[12px] bg-[#0F766E] px-4 text-sm font-bold text-[#FFFFFF] hover:bg-[#115E59]"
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
                className="press-feedback inline-flex min-h-[56px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3.5 text-xs font-semibold text-[#525B65] hover:bg-[#F7F8F6] hover:text-[#111827] disabled:opacity-50"
              >
                <ImagePlus className="h-4 w-4 text-[#0F766E]" />
                <span>Galeri</span>
              </button>

              <button
                type="button"
                disabled={starting || capturing || !cameraReady || Boolean(cameraError)}
                onClick={handleSnapPhoto}
                className="press-feedback inline-flex min-h-[56px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-[12px] bg-[#0F766E] px-4 text-sm font-bold text-[#FFFFFF] hover:bg-[#115E59] disabled:cursor-not-allowed disabled:opacity-55"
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
