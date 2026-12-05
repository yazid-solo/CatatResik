"use client";

/**
 * Utilitas media client-side:
 * - Deteksi codec MediaRecorder lintas Android (`audio/webm`) & iOS (`audio/mp4`)
 * - Kompresi foto dari live kamera (`<video>`) maupun berkas gambar via HTML `<canvas>`
 *   ke lebar maks `1280px` & ukuran `< 500 KB`
 */

export const MAX_AUDIO_DURATION_SECONDS = 30;
export const MAX_IMAGE_DIMENSION_PX = 1024;
export const TARGET_IMAGE_MAX_BYTES = 260 * 1024; // 260 KB agar upload & baca AI jauh lebih cepat (< 500 KB)
export const HARD_UPLOAD_MAX_BYTES = 4 * 1024 * 1024; // 4 MB batas Backend
export const MAX_RAW_INPUT_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MB anti OOM browser

export interface SupportedAudioCodec {
  mimeType: string;
  extension: string;
}

const AUDIO_CODEC_CANDIDATES: SupportedAudioCodec[] = [
  { mimeType: "audio/webm;codecs=opus", extension: "webm" },
  { mimeType: "audio/webm", extension: "webm" },
  { mimeType: "audio/mp4;codecs=mp4a.40.2", extension: "m4a" },
  { mimeType: "audio/mp4", extension: "m4a" },
  { mimeType: "audio/ogg;codecs=opus", extension: "ogg" },
];

/** Pilih codec audio terbaik yang didukung browser (Android -> webm, iOS -> mp4/m4a). */
export function detectSupportedAudioCodec(): SupportedAudioCodec | null {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") {
    return null;
  }
  for (const candidate of AUDIO_CODEC_CANDIDATES) {
    if (typeof MediaRecorder.isTypeSupported === "function") {
      if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
        return candidate;
      }
    }
  }
  return { mimeType: "", extension: "webm" };
}

export interface CompressedImageResult {
  blob: Blob;
  filename: string;
  width: number;
  height: number;
  bytes: number;
  previewUrl: string;
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Foto tidak dapat dibaca. Pastikan Anda memilih gambar yang jelas dan tidak rusak."));
    };
    img.src = url;
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Gagal menyiapkan foto. Silakan coba ambil foto ulang."));
      },
      "image/jpeg",
      quality,
    );
  });
}

/**
 * Helper bersama untuk mengompresi sumber visual (`<img>` atau `<video>`)
 * lewat HTML `<canvas>` ke maks `1280px` dan target `< 500 KB`.
 */
async function compressVisualSource(
  source: HTMLImageElement | HTMLVideoElement,
  naturalW: number,
  naturalH: number,
  outputFilename: string,
): Promise<CompressedImageResult> {
  if (!naturalW || !naturalH) {
    throw new Error("Foto tidak terbaca dengan benar. Silakan ambil foto ulang.");
  }

  let scale = Math.min(1, MAX_IMAGE_DIMENSION_PX / Math.max(naturalW, naturalH));
  let width = Math.max(1, Math.round(naturalW * scale));
  let height = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Perangkat ini belum dapat memproses foto secara langsung.");
  }

  const renderAtSize = async (w: number, h: number, quality: number): Promise<Blob> => {
    canvas.width = w;
    canvas.height = h;
    // Latar putih untuk PNG transparan agar tulisan nota tetap kontras saat jadi JPEG.
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    return canvasToJpegBlob(canvas, quality);
  };

  let quality = 0.8;
  let blob = await renderAtSize(width, height, quality);

  // Turunkan kualitas bertahap hingga < 500 KB; bila masih di atas 500 KB, perkecil dimensi.
  while (blob.size > TARGET_IMAGE_MAX_BYTES && quality > 0.45) {
    quality = Math.max(0.45, Number((quality - 0.1).toFixed(2)));
    blob = await renderAtSize(width, height, quality);
  }

  if (blob.size > TARGET_IMAGE_MAX_BYTES) {
    scale = scale * 0.78;
    width = Math.max(320, Math.round(naturalW * scale));
    height = Math.max(320, Math.round(naturalH * scale));
    blob = await renderAtSize(width, height, 0.72);
  }

  if (blob.size > HARD_UPLOAD_MAX_BYTES) {
    throw new Error("Ukuran foto masih terlalu besar (maksimal 4 MB). Coba ambil foto ulang.");
  }

  const previewUrl = URL.createObjectURL(blob);

  return {
    blob,
    filename: outputFilename,
    width,
    height,
    bytes: blob.size,
    previewUrl,
  };
}

/**
 * Ambil satu frame langsung dari stream kamera `<video>` lalu kompres ke JPEG `< 500 KB`.
 */
export async function compressVideoFrameForUpload(
  video: HTMLVideoElement,
  filename = `kamera_${Date.now()}.jpg`,
): Promise<CompressedImageResult> {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    throw new Error("Kamera belum siap. Tunggu gambar tampil sebentar lalu tekan Ambil Foto.");
  }
  return compressVisualSource(video, video.videoWidth, video.videoHeight, filename);
}

const ACCEPTED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

/**
 * Kompres foto nota/struk/QRIS dari galeri/berkas via HTML `<canvas>` ke lebar maks `1280px`
 * dan target ukuran `< 500 KB` (menjaga batas 4 MB Backend & mempercepat unggahan di HP).
 */
export async function compressImageForUpload(file: File): Promise<CompressedImageResult> {
  const mime = (file.type || "").toLowerCase();
  if (mime === "image/svg+xml" || (mime && !ACCEPTED_IMAGE_TYPES.has(mime))) {
    throw new Error("Jenis berkas tidak didukung. Mohon pilih foto berformat JPG atau PNG.");
  }
  if (file.size === 0) {
    throw new Error("Foto kosong atau belum termuat. Silakan ambil foto ulang.");
  }
  if (file.size > MAX_RAW_INPUT_IMAGE_BYTES) {
    throw new Error("Ukuran foto terlalu besar. Pilih foto lain yang lebih ringan.");
  }

  const img = await loadImageElement(file);
  const baseName = file.name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]+/g, "_") || "nota";
  const filename = `${baseName.slice(0, 40)}.jpg`;

  return compressVisualSource(
    img,
    img.naturalWidth || img.width,
    img.naturalHeight || img.height,
    filename,
  );
}
