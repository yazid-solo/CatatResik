"use client";

/**
 * Utilitas media client-side:
 * - Deteksi codec MediaRecorder lintas Android (`audio/webm`) & iOS (`audio/mp4`)
 * - Kompresi foto berketajaman tinggi (OCR-grade) dari kamera live, `ImageCapture.takePhoto()`,
 *   maupun berkas galeri via HTML `<canvas>` ke lebar maks `1280px` (tinggi maks `1920px` agar
 *   struk panjang & screenshot QRIS potret tetap terbaca tajam) dengan target `< 460 KB` (`< 500 KB`)
 * - Mendukung crop digital zoom (`1x / 1.5x / 2x`) & pencerah LUT universal untuk perangkat tanpa lampu LED
 */

export const MAX_AUDIO_DURATION_SECONDS = 30;
export const MAX_IMAGE_DIMENSION_PX = 1280;
export const MAX_IMAGE_HEIGHT_PX = 1920;
export const TARGET_IMAGE_MAX_BYTES = 460 * 1024; // < 500 KB namun tetap tajam untuk tulisan struk kecil
export const HARD_UPLOAD_MAX_BYTES = 4 * 1024 * 1024; // 4 MB batas Backend
export const MAX_RAW_INPUT_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MB anti OOM browser

export interface SupportedAudioCodec {
  mimeType: string;
  extension: string;
}

export interface VisualCaptureOptions {
  /** Faktor crop zoom digital (>= 1) untuk perangkat tanpa kontrol zoom hardware. */
  digitalZoom?: number;
  /** Aktifkan pencerah & kontras ringan (Mode Terang) untuk nota di pencahayaan redup. */
  brighten?: boolean;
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

// Tabel LUT 256 nilai (universal di semua browser termasuk iOS Safari) untuk Mode Terang anti-gelap.
let cachedBrightenLut: Uint8ClampedArray | null = null;
function getBrightenLut(): Uint8ClampedArray {
  if (cachedBrightenLut) return cachedBrightenLut;
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i += 1) {
    const gammaLifted = Math.pow(i / 255, 0.8) * 255 * 1.06;
    const contrasted = 128 + (gammaLifted - 128) * 1.12;
    lut[i] = Math.max(0, Math.min(255, Math.round(contrasted)));
  }
  cachedBrightenLut = lut;
  return lut;
}

function applyBrightenLut(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  try {
    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;
    const lut = getBrightenLut();
    for (let i = 0; i < data.length; i += 4) {
      data[i] = lut[data[i]];
      data[i + 1] = lut[data[i + 1]];
      data[i + 2] = lut[data[i + 2]];
    }
    ctx.putImageData(imageData, 0, 0);
  } catch {
    // Abaikan dengan aman bila canvas tidak mengizinkan getImageData.
  }
}

function loadImageElement(sourceBlob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(sourceBlob);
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
 * lewat HTML `<canvas>` dengan ketajaman OCR untuk tulisan struk/nota kecil:
 * - Mendukung crop zoom digital (WYSIWYG sesuai tampilan kamera) dan Mode Terang
 * - Lebar maks `1280px` & tinggi maks `1920px` (struk vertikal/screenshot QRIS panjang tidak tergerus buram)
 * - Kualitas awal JPEG `0.90` dengan batas bawah aman `0.68` agar angka kecil tetap tegas
 */
async function compressVisualSource(
  source: HTMLImageElement | HTMLVideoElement,
  naturalW: number,
  naturalH: number,
  outputFilename: string,
  options?: VisualCaptureOptions,
): Promise<CompressedImageResult> {
  if (!naturalW || !naturalH) {
    throw new Error("Foto tidak terbaca dengan benar. Silakan ambil foto ulang.");
  }

  const zoom = Math.max(1, Math.min(4, options?.digitalZoom ?? 1));
  const brighten = Boolean(options?.brighten);

  const srcW = naturalW / zoom;
  const srcH = naturalH / zoom;
  const srcX = (naturalW - srcW) / 2;
  const srcY = (naturalH - srcH) / 2;

  let scale = Math.min(1, MAX_IMAGE_DIMENSION_PX / srcW, MAX_IMAGE_HEIGHT_PX / srcH);
  let width = Math.max(1, Math.round(srcW * scale));
  let height = Math.max(1, Math.round(srcH * scale));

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
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, srcX, srcY, srcW, srcH, 0, 0, w, h);
    if (brighten) {
      applyBrightenLut(ctx, w, h);
    }
    return canvasToJpegBlob(canvas, quality);
  };

  let quality = 0.9;
  let blob = await renderAtSize(width, height, quality);

  // Turunkan kualitas secara halus (tetap >= 0.68 agar huruf & angka kecil tidak hancur artefak JPEG).
  while (blob.size > TARGET_IMAGE_MAX_BYTES && quality > 0.68) {
    quality = Math.max(0.68, Number((quality - 0.06).toFixed(2)));
    blob = await renderAtSize(width, height, quality);
  }

  // Jika masih di atas target (misal foto penuh tekstur padat), perkecil dimensi sedikit dengan kualitas tetap tajam.
  if (blob.size > TARGET_IMAGE_MAX_BYTES) {
    scale = scale * 0.84;
    width = Math.max(480, Math.round(srcW * scale));
    height = Math.max(480, Math.round(srcH * scale));
    blob = await renderAtSize(width, height, 0.78);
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
 * Ambil satu frame langsung dari stream kamera `<video>` lalu kompres ke JPEG tajam `< 500 KB`.
 */
export async function compressVideoFrameForUpload(
  video: HTMLVideoElement,
  filename = `kamera_${Date.now()}.jpg`,
  options?: VisualCaptureOptions,
): Promise<CompressedImageResult> {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    throw new Error("Kamera belum siap. Tunggu gambar tampil sebentar lalu tekan Ambil Foto.");
  }
  return compressVisualSource(video, video.videoWidth, video.videoHeight, filename, options);
}

/**
 * Kompres foto resolusi penuh hasil `ImageCapture.takePhoto()` ke JPEG tajam `<= 1280px` & `< 500 KB`.
 */
export async function compressPhotoBlobForUpload(
  photoBlob: Blob,
  filename = `kamera_${Date.now()}.jpg`,
  options?: VisualCaptureOptions,
): Promise<CompressedImageResult> {
  if (!photoBlob || photoBlob.size === 0) {
    throw new Error("Foto tidak terbaca dengan benar. Silakan ambil foto ulang.");
  }
  const img = await loadImageElement(photoBlob);
  return compressVisualSource(
    img,
    img.naturalWidth || img.width,
    img.naturalHeight || img.height,
    filename,
    options,
  );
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
 * (tinggi maks `1920px`) dan target ukuran `< 500 KB` agar tulisan kecil tetap terbaca jernih.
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
