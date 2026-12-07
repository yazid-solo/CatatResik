"use client";

import { AlertCircle, RefreshCw } from "lucide-react";
import Link from "next/link";

interface ErrorBoundaryProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function AppErrorBoundary({ reset }: ErrorBoundaryProps) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#EFF4F2] px-4 py-8 text-[#111827]">
      <div className="ledger-card w-full max-w-md p-6 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#FEE2E2] text-[#B91C1C]">
          <AlertCircle className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-base font-bold text-[#111827]">
          Terjadi Gangguan Tampilan Sementara
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-[#525B65]">
          Data transaksi Anda tetap aman di server. Ketuk tombol di bawah untuk memuat ulang halaman.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={reset}
            className="press-feedback inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[12px] bg-[#0F766E] px-4 text-xs font-bold text-[#FFFFFF] hover:bg-[#115E59]"
          >
            <RefreshCw className="h-4 w-4" />
            <span>Coba Lagi</span>
          </button>
          <Link
            href="/"
            className="press-feedback inline-flex min-h-[44px] items-center rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-4 text-xs font-semibold text-[#525B65] hover:text-[#111827]"
          >
            Kembali ke Beranda
          </Link>
        </div>
      </div>
    </main>
  );
}

