import Link from "next/link";

import { BrandMark } from "@/components/BrandMark";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#F7F8F6] px-4">
      <div className="ledger-card w-full max-w-sm p-6 text-center">
        <BrandMark size={88} className="mx-auto" />
        <h1 className="mt-4 text-lg font-bold text-[#111827]">Halaman Tidak Ditemukan</h1>
        <p className="mt-1.5 text-xs leading-relaxed text-[#525B65]">
          Tautan yang Anda buka tidak tersedia di buku kas CatatResik.
        </p>
        <Link
          href="/"
          className="press-feedback mt-5 inline-flex min-h-[48px] w-full items-center justify-center rounded-[12px] bg-[#0F766E] px-4 text-sm font-semibold text-[#FFFFFF] hover:bg-[#115E59]"
        >
          Kembali ke Catat
        </Link>
      </div>
    </main>
  );
}
