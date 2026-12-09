"use client";

import { AlertCircle, CheckCircle2, Loader2, LogOut, Store } from "lucide-react";
import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { BrandMark } from "@/components/BrandMark";
import { LaundryBubblesBackground } from "@/components/LaundryBubblesBackground";
import { RevealSequence } from "@/components/RevealSequence";
import { SplitWords } from "@/components/SplitWords";
import { ApiError, getAuthMe, setupShop } from "@/lib/api-client";
import { isSupabaseConfigured } from "@/lib/env";
import { EASE_OUT_EXPO } from "@/lib/motion-presets";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

const GENERIC_PRESET_PREVIEW = [
  "Cuci Setrika Reguler (kg)",
  "Cuci Express (kg)",
  "Selimut / Sprei (rentang)",
  "Bed Cover (rentang)",
  "Jas / Satuan (pcs)",
  "Antar-Jemput (trip)",
];

export default function OnboardingPage() {
  const router = useRouter();

  const [checking, setChecking] = useState(true);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [shopName, setShopName] = useState("");
  const [waNumber, setWaNumber] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    getAuthMe()
      .then((me) => {
        if (!active) return;
        if (!me.needs_onboarding && me.shop) {
          router.replace("/");
          return;
        }
        setUserEmail(me.email);
        setChecking(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          router.replace("/login");
          return;
        }
        setErrorMessage(
          err instanceof ApiError ? err.message : "Gagal memeriksa akun Anda. Silakan muat ulang.",
        );
        setChecking(false);
      });

    return () => {
      active = false;
    };
  }, [router]);

  const handleLogout = async () => {
    if (isSupabaseConfigured()) {
      await getSupabaseBrowserClient().auth.signOut();
    }
    router.replace("/login");
    router.refresh();
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting || submittingRef.current) return;
    setErrorMessage(null);

    if (!shopName.trim()) {
      setErrorMessage("Nama usaha laundry wajib diisi.");
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      await setupShop({
        shop_name: shopName.trim(),
        wa_number: waNumber.trim() || null,
      });
      router.replace("/");
      router.refresh();
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof ApiError
          ? err.message
          : "Gagal menyimpan profil toko. Silakan coba lagi.",
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const backdropLayer = (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <LaundryBubblesBackground interactiveParallax withStudioBackdrop />
    </div>
  );

  if (checking) {
    return (
      <main className="relative flex min-h-dvh items-center justify-center bg-[#EFF4F2] px-4 text-sm text-[#525B65]">
        {backdropLayer}
        <div className="glassy-pill relative z-10 inline-flex items-center rounded-full px-5 py-3 text-sm font-medium text-[#525B65]">
          <Loader2 className="mr-2 h-5 w-5 animate-spin text-[#0F766E]" />
          Menyiapkan akun Anda...
        </div>
      </main>
    );
  }

  return (
    <main className="relative min-h-dvh bg-[#EFF4F2] px-4 py-6 sm:px-6 sm:py-10">
      {backdropLayer}
      <div className="relative z-10 mx-auto w-full max-w-lg">
        {/* Baris atas identitas + tombol keluar */}
        <header className="mb-6 flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-3">
            <BrandMark size={52} />
            <div className="border-l border-[#E5E7E2] pl-3">
              <p className="text-xs font-semibold text-[#111827]">Siapkan Profil Toko</p>
              {userEmail && <p className="text-xs text-[#525B65]">{userEmail}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="press-feedback inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-xs font-semibold text-[#525B65] hover:text-[#111827]"
          >
            <LogOut className="h-4 w-4" />
            Keluar
          </button>
        </header>

        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: EASE_OUT_EXPO }}
          className="ledger-card p-5 sm:p-6"
        >
          <div className="inline-flex items-center gap-2 rounded-full bg-[#F0FDFA] px-3 py-1 text-xs font-semibold text-[#0F766E]">
            <Store className="h-3.5 w-3.5" />
            Siap dalam 10 Detik
          </div>

          <SplitWords
            as="h1"
            immediate
            text="Satu langkah lagi sebelum mulai mencatat."
            className="mt-3 text-xl font-bold leading-snug text-[#111827] sm:text-2xl"
          />
          <p className="mt-1.5 text-sm leading-relaxed text-[#525B65]">
            Tulis nama laundry Anda. Daftar harga awal akan langsung disiapkan dan dapat diubah
            kapan saja.
          </p>

          {errorMessage && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/70 p-3 text-xs text-[#B91C1C]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="onboarding-shop-name"
                className="mb-1.5 block text-xs font-semibold text-[#111827]"
              >
                Nama Usaha Laundry <span className="text-[#BE123C]">*</span>
              </label>
              <input
                id="onboarding-shop-name"
                type="text"
                required
                autoFocus
                maxLength={120}
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                placeholder="Masukkan nama usaha laundry"
                className="min-h-[50px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3.5 text-sm text-[#111827] placeholder:text-[#525B65]/60 focus:border-[#0F766E]"
              />
            </div>

            <div>
              <label
                htmlFor="onboarding-wa"
                className="mb-1.5 block text-xs font-semibold text-[#111827]"
              >
                Nomor WhatsApp Toko{" "}
                <span className="font-normal text-[#525B65]">(opsional)</span>
              </label>
              <input
                id="onboarding-wa"
                type="tel"
                inputMode="tel"
                maxLength={32}
                value={waNumber}
                onChange={(e) => setWaNumber(e.target.value)}
                placeholder="Format 08... atau 628..."
                className="num-tabular min-h-[50px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3.5 text-sm text-[#111827] placeholder:text-[#525B65]/60 focus:border-[#0F766E]"
              />
            </div>

            <div className="rounded-[12px] border border-[#E5E7E2] bg-[#F7F8F6] p-3.5">
              <p className="text-xs font-semibold text-[#111827]">
                Daftar harga awal yang langsung disiapkan:
              </p>
              <RevealSequence immediate delay={0.14} stagger={0.05} yOffset={10}>
                <ul className="mt-2 grid grid-cols-1 gap-1.5 text-xs text-[#525B65] sm:grid-cols-2">
                  {GENERIC_PRESET_PREVIEW.map((item) => (
                    <li key={item} data-reveal-item className="flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0F766E]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </RevealSequence>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="press-feedback flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[12px] bg-[#0F766E] px-4 text-sm font-semibold text-[#FFFFFF] hover:bg-[#115E59] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-5 w-5 animate-spin" />}
              <span>Simpan &amp; Mulai Catat</span>
            </button>
          </form>
        </motion.div>
      </div>
    </main>
  );
}
