"use client";

import { Camera, Loader2 } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";

import { compressImageForUpload, type CompressedImageResult } from "@/lib/media";

interface PhotoCaptureButtonProps {
  disabled?: boolean;
  label?: string;
  onPhotoReady: (result: CompressedImageResult) => void;
  onError: (message: string) => void;
  className?: string;
}

/**
 * Tombol Foto Nota / Struk / Bukti QRIS (`56px`).
 * Mendukung kamera langsung maupun galeri HP, lalu mengompres foto lewat HTML `<canvas>`
 * ke lebar maks `1280px` dan ukuran `< 500 KB` sebelum dikirim ke FastAPI.
 */
export function PhotoCaptureButton({
  disabled = false,
  label = "Foto Nota",
  onPhotoReady,
  onError,
  className = "",
}: PhotoCaptureButtonProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [compressing, setCompressing] = useState(false);

  const handleOpenPicker = () => {
    if (disabled || compressing) return;
    inputRef.current?.click();
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset value agar file yang sama bisa dipilih ulang jika perlu.
    event.target.value = "";
    if (!file) return;

    setCompressing(true);
    try {
      const compressed = await compressImageForUpload(file);
      onPhotoReady(compressed);
    } catch (err: unknown) {
      onError(
        err instanceof Error
          ? err.message
          : "Gagal memproses foto. Pastikan format file adalah JPEG, PNG, atau WebP.",
      );
    } finally {
      setCompressing(false);
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleFileChange}
        className="sr-only"
        aria-label="Pilih foto nota, struk, atau bukti QRIS"
      />
      <button
        type="button"
        onClick={handleOpenPicker}
        disabled={disabled || compressing}
        className={`press-feedback inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-4 text-sm font-semibold text-[#111827] hover:border-[#0F766E]/40 hover:bg-[#F0FDFA]/50 disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
      >
        {compressing ? (
          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[#0F766E]" />
        ) : (
          <Camera className="h-5 w-5 shrink-0 text-[#0F766E]" />
        )}
        <span className="truncate">{compressing ? "Mengompresi..." : label}</span>
      </button>
    </>
  );
}
