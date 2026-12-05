"use client";

import { Camera } from "lucide-react";

interface PhotoCaptureButtonProps {
  disabled?: boolean;
  label?: string;
  onOpenCamera: () => void;
  className?: string;
}

/**
 * Tombol Foto Nota / Struk / Bukti QRIS (`56px`).
 * Langsung membuka kamera live (`CameraCaptureModal` via `getUserMedia`) untuk menjepret foto,
 * bukan membuka dialog file explorer.
 */
export function PhotoCaptureButton({
  disabled = false,
  label = "Foto Nota",
  onOpenCamera,
  className = "",
}: PhotoCaptureButtonProps) {
  return (
    <button
      type="button"
      onClick={() => {
        if (!disabled) onOpenCamera();
      }}
      disabled={disabled}
      className={`press-feedback inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-4 text-sm font-semibold text-[#111827] hover:border-[#0F766E]/40 hover:bg-[#F0FDFA]/50 disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
    >
      <Camera className="h-5 w-5 shrink-0 text-[#0F766E]" />
      <span className="truncate">{label}</span>
    </button>
  );
}
