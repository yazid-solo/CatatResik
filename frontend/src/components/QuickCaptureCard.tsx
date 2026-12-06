"use client";

import { Loader2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useId, useState } from "react";

import { useDashboard } from "@/components/DashboardProvider";
import { PhotoCaptureButton } from "@/components/PhotoCaptureButton";
import { VoiceRecorderButton } from "@/components/VoiceRecorderButton";
import { CONTENT_TRANSITION } from "@/lib/motion-presets";

interface QuickCaptureCardProps {
  className?: string;
}

/**
 * Kartu `Catat Cepat` tunggal (DRY) yang dipakai bersama pada:
 * - Kolom Kiri Desktop (`>= 1024px`) di `(dashboard)/layout.tsx`
 * - Grid 2-Kolom Tablet (`768px–1023px`) di Tab `Catat`
 * Mempertahankan seluruh progres AI transparan, tombol Batal, error banner, fallback manual foto,
 * serta tombol Rekam Suara & Foto Nota / Struk / QRIS.
 */
export function QuickCaptureCard({ className = "" }: QuickCaptureCardProps) {
  const [recording, setRecording] = useState(false);
  const instanceId = useId();
  const {
    extracting,
    extractCooldownSeconds,
    captureError,
    hasFailedPhoto,
    clearCaptureError,
    openManualSheetWithFailedPhoto,
    handleAudioRecorded,
    openCameraModal,
    cancelExtraction,
    setCaptureErrorMessage,
  } = useDashboard();

  const captureDisabled = Boolean(extracting) || extractCooldownSeconds > 0;

  return (
    <section
      aria-label="Panel input cepat"
      className={`ledger-card ledger-card-lift flex flex-col justify-between p-4 sm:p-5 ${className}`}
    >
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#525B65]">Catat Cepat</p>
        <p className="mt-1 text-xs leading-relaxed text-[#525B65]">
          Rekam pesanan suara atau unggah foto nota, struk bahan, dan bukti bayar QRIS.
        </p>

        {/* Progres AI Transparan + Tombol Batal */}
        <AnimatePresence initial={false}>
          {extracting && (
            <motion.div
              key={`extracting-${instanceId}`}
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={CONTENT_TRANSITION}
              role="status"
              aria-live="polite"
              className="mt-3 flex items-center justify-between gap-2 rounded-[12px] border border-[#0F766E]/25 bg-[#F0FDFA] px-3 py-2 text-xs font-semibold text-[#0F766E]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                <span className="truncate">{extracting.stepLabel}</span>
              </div>
              <button
                type="button"
                onClick={cancelExtraction}
                className="shrink-0 rounded-[8px] px-2 py-1 text-[11px] font-bold text-[#525B65] hover:bg-[#0F766E]/10 hover:text-[#111827]"
              >
                Batal
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Error Capture / Validasi / Rate Limit */}
        <AnimatePresence initial={false}>
          {captureError && (
            <motion.div
              key={`capture-error-${instanceId}`}
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={CONTENT_TRANSITION}
              role="alert"
              className="mt-3 space-y-2 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/70 p-2.5 text-xs text-[#B91C1C]"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="leading-relaxed">
                  {captureError}
                  {extractCooldownSeconds > 0 ? ` (${extractCooldownSeconds} dtk)` : ""}
                </span>
                <button
                  type="button"
                  onClick={clearCaptureError}
                  aria-label="Tutup pemberitahuan"
                  className="shrink-0 rounded p-0.5 hover:bg-[#B91C1C]/10"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {hasFailedPhoto && (
                <button
                  type="button"
                  onClick={openManualSheetWithFailedPhoto}
                  className="press-feedback inline-flex min-h-[38px] w-full items-center justify-center rounded-[10px] bg-[#0F766E] px-3 text-xs font-bold text-[#FFFFFF] hover:bg-[#115E59]"
                >
                  Catat Manual + Simpan Foto Ini
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="mt-4 space-y-2.5">
        <VoiceRecorderButton
          disabled={captureDisabled}
          onRecordingChange={setRecording}
          onAudioReady={handleAudioRecorded}
          onError={setCaptureErrorMessage}
        />
        {!recording && (
          <PhotoCaptureButton
            disabled={captureDisabled}
            label="Foto Nota / Struk / QRIS"
            onOpenCamera={openCameraModal}
          />
        )}
      </div>
    </section>
  );
}

