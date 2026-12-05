"use client";

import {
  AlertCircle,
  BookOpenCheck,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Mic,
  ShieldCheck,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { AuthSplashScreen } from "@/components/AuthSplashScreen";
import { BrandMark } from "@/components/BrandMark";
import { RevealSequence } from "@/components/RevealSequence";
import { SplitWords } from "@/components/SplitWords";
import {
  ApiError,
  getAuthMe,
  loginWithEmail,
  registerWithEmail,
  syncSupabaseSession,
} from "@/lib/api-client";
import { isApiConfigured, isSupabaseConfigured, resolveAppOrigin } from "@/lib/env";
import { EASE_OUT_EXPO, EXPAND_TRANSITION, SPRING_TAB } from "@/lib/motion-presets";
import { sanitizeNextPath } from "@/lib/security";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type AuthMode = "login" | "register";
type SplashPhase = "playing" | "docking" | "landed" | "done";

// Ingat di memori agar splash tampil saat pertama kali membuka/reload /login,
// namun tidak mengulang saat perpindahan rute internal di dalam SPA.
let hasShownAuthSplash = false;

function GoogleGlyph() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.29 14.29A7.2 7.2 0 0 1 4.91 12c0-.8.14-1.57.38-2.29v-3.1H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.61l4 3.1c.94-2.84 3.59-4.95 6.71-4.95Z"
      />
    </svg>
  );
}

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [mode, setMode] = useState<AuthMode>("login");
  const [shopName, setShopName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [waNumber, setWaNumber] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  const envReady = isSupabaseConfigured() && isApiConfigured();
  const nextPath = sanitizeNextPath(searchParams.get("next"));
  const hasAuthNoticeParam = Boolean(searchParams.get("reason") || searchParams.get("error"));
  const brandAnchorRef = useRef<HTMLDivElement | null>(null);
  const [splashPhase, setSplashPhase] = useState<SplashPhase>(() =>
    !hasShownAuthSplash && !hasAuthNoticeParam ? "playing" : "done",
  );

  const handleDockStart = useCallback(() => {
    setSplashPhase((prev) => (prev === "playing" ? "docking" : prev));
  }, []);

  const handleLogoLanded = useCallback(() => {
    setSplashPhase((prev) => (prev === "done" ? "done" : "landed"));
  }, []);

  const handleSplashComplete = useCallback(() => {
    hasShownAuthSplash = true;
    setSplashPhase("done");
  }, []);

  useEffect(() => {
    const reason = searchParams.get("reason");
    const oauthErr = searchParams.get("error");
    if (reason === "session_expired") {
      setInfoMessage("Sesi login Anda berakhir. Silakan masuk kembali untuk melanjutkan.");
    } else if (oauthErr === "oauth_denied") {
      setErrorMessage("Login dengan Google dibatalkan. Anda dapat mencoba lagi atau masuk dengan email.");
    } else if (oauthErr === "oauth_failed") {
      setErrorMessage("Gagal memverifikasi akun Google. Silakan coba masuk kembali.");
    }
  }, [searchParams]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const handleModeSwitch = (nextMode: AuthMode) => {
    setMode(nextMode);
    setErrorMessage(null);
    setInfoMessage(null);
  };

  const handleGoogleLogin = async () => {
    setErrorMessage(null);
    setInfoMessage(null);

    if (!isSupabaseConfigured()) {
      setErrorMessage("Konfigurasi Supabase belum lengkap pada frontend/.env.local.");
      return;
    }

    setGoogleLoading(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const origin = resolveAppOrigin();
      const callbackUrl = new URL("/auth/callback", origin);
      if (nextPath !== "/") {
        callbackUrl.searchParams.set("next", nextPath);
      }

      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: callbackUrl.toString(),
          queryParams: {
            access_type: "offline",
            prompt: "select_account",
          },
        },
      });

      if (error) {
        setErrorMessage(error.message || "Gagal memulai autentikasi Google.");
        setGoogleLoading(false);
      }
    } catch {
      setErrorMessage("Tidak dapat memulai login Google. Periksa koneksi internet Anda.");
      setGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (cooldownSeconds > 0) return;

    setErrorMessage(null);
    setInfoMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage("Email dan kata sandi wajib diisi.");
      return;
    }

    if (mode === "register") {
      if (!shopName.trim()) {
        setErrorMessage("Nama usaha laundry wajib diisi.");
        return;
      }
      if (password.length < 6) {
        setErrorMessage("Kata sandi minimal 6 karakter.");
        return;
      }
    }

    setSubmitting(true);
    try {
      if (mode === "register") {
        const res = await registerWithEmail({
          shop_name: shopName.trim(),
          email: trimmedEmail,
          password,
          wa_number: waNumber.trim() || null,
        });

        if (res.email_confirmation_required || !res.access_token || !res.refresh_token) {
          setInfoMessage(res.message);
          setMode("login");
          setPassword("");
          return;
        }

        await syncSupabaseSession(res.access_token, res.refresh_token);
        router.replace(res.needs_onboarding ? "/onboarding" : nextPath);
        router.refresh();
        return;
      }

      // Mode Masuk
      const session = await loginWithEmail({
        email: trimmedEmail,
        password,
      });

      await syncSupabaseSession(session.access_token, session.refresh_token);

      let needsOnboarding = session.needs_onboarding;
      if (!needsOnboarding && !session.shop) {
        const me = await getAuthMe(session.access_token);
        needsOnboarding = me.needs_onboarding;
      }

      router.replace(needsOnboarding ? "/onboarding" : nextPath);
      router.refresh();
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
        if (err.status === 429 && err.retryAfterSeconds) {
          setCooldownSeconds(err.retryAfterSeconds);
        }
      } else {
        setErrorMessage("Terjadi kesalahan saat memproses akun. Silakan coba lagi.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isDisabled = submitting || googleLoading || cooldownSeconds > 0;
  const showSplashOverlay = splashPhase !== "done";
  const contentReady = splashPhase !== "playing";
  const showRealLogo = splashPhase === "landed" || splashPhase === "done";

  return (
    <>
      {showSplashOverlay && (
        <AuthSplashScreen
          targetLogoRef={brandAnchorRef}
          onDockStart={handleDockStart}
          onLogoLanded={handleLogoLanded}
          onComplete={handleSplashComplete}
        />
      )}

      <main
        aria-hidden={splashPhase === "playing"}
        className="relative min-h-dvh overflow-x-clip bg-[#F7F8F6] px-4 py-6 sm:px-6 lg:flex lg:items-center lg:justify-center lg:py-10"
      >
        {/* Kontinuitas latar halus dari Splash Screen agar perpindahan terasa satu ruang */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-80 opacity-65"
          style={{
            backgroundImage:
              "radial-gradient(ellipse 70% 60% at 50% 0%, rgba(240, 253, 250, 0.95) 0%, rgba(247, 248, 246, 0) 75%)",
          }}
        />

        {/* Grid utama tetap stabil tanpa transform agar koordinat brandAnchorRef 100% presisi saat logo terbang */}
        <div className="relative z-10 mx-auto grid w-full max-w-5xl grid-cols-1 items-center gap-7 lg:grid-cols-12 lg:gap-12">
          {/* Panel kiri — ringkasan fungsi nyata untuk layar desktop & ringkas di mobile */}
          <section className="space-y-5 lg:col-span-6">
            <div className="flex items-center gap-3.5">
              {/* Jangkar tujuan pendaratan logo dari Splash Screen */}
              <div
                ref={brandAnchorRef}
                className={`shrink-0 ${showRealLogo ? "opacity-100" : "opacity-0"}`}
              >
                <BrandMark
                  size={84}
                  className="transition-transform duration-300 hover:scale-[1.03]"
                />
              </div>

              <motion.div
                initial={false}
                animate={contentReady ? { opacity: 1, x: 0 } : { opacity: 0, x: -12 }}
                transition={{ duration: 0.45, delay: 0.16, ease: EASE_OUT_EXPO }}
                className="space-y-1"
              >
                <span className="inline-flex items-center rounded-full border border-[#0F766E]/20 bg-[#F0FDFA] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F766E]">
                  Buku Kas UMKM Laundry
                </span>
                <p className="text-xs font-medium text-[#525B65]">
                  Suara &amp; Foto Nota Otomatis
                </p>
              </motion.div>
            </div>

            <div className="space-y-2.5">
              {contentReady ? (
                <SplitWords
                  key="login-hero-ready"
                  as="h1"
                  immediate
                  delay={0.14}
                  text="Catat cucian lewat suara dan foto nota, rapi sampai tutup kas."
                  className="text-2xl font-bold leading-snug tracking-tight text-[#111827] sm:text-3xl lg:text-[34px] lg:leading-tight"
                />
              ) : (
                <h1 className="text-2xl font-bold leading-snug tracking-tight text-[#111827] opacity-0 sm:text-3xl lg:text-[34px] lg:leading-tight">
                  Catat cucian lewat suara dan foto nota, rapi sampai tutup kas.
                </h1>
              )}

              <motion.div
                initial={false}
                animate={contentReady ? { opacity: 1, y: 0 } : { opacity: 0, y: 12 }}
                transition={{ duration: 0.48, delay: 0.24, ease: EASE_OUT_EXPO }}
                className="space-y-2.5"
              >
                <p className="max-w-lg text-sm leading-relaxed text-[#525B65] sm:text-[15px]">
                  Dirancang untuk meja kasir laundry yang sibuk. Ucapkan pesanan saat tangan basah,
                  foto nota atau bukti QRIS, dan kirim nota WhatsApp dalam satu ketukan.
                </p>

                {/* Ringkasan kapabilitas ringkas khusus HP & Tablet agar form tetap di atas fold */}
                <div className="flex flex-wrap gap-1.5 pt-1 lg:hidden">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E7E2] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-semibold text-[#111827]">
                    <Mic className="h-3.5 w-3.5 text-[#0F766E]" />
                    Suara &amp; Foto
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E7E2] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-semibold text-[#111827]">
                    <Camera className="h-3.5 w-3.5 text-[#0F766E]" />
                    Arsip Struk &amp; QRIS
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E7E2] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-semibold text-[#111827]">
                    <BookOpenCheck className="h-3.5 w-3.5 text-[#0F766E]" />
                    Tutup Kas
                  </span>
                </div>
              </motion.div>
            </div>

            {/* Tetap terpasang di DOM agar tinggi grid tidak bergeser saat koordinat logo diukur */}
            <RevealSequence
              immediate
              active={contentReady}
              delay={0.28}
              stagger={0.08}
              yOffset={16}
              className="hidden space-y-3 pt-2 lg:block"
            >
              <div
                data-reveal-item
                className="group ledger-card ledger-card-interactive flex items-start gap-3 p-3.5"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[#F0FDFA] text-[#0F766E] transition-colors duration-200 group-hover:bg-[#0F766E] group-hover:text-[#FFFFFF]">
                  <Mic className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#111827]">Suara &amp; Foto Nota Sekejap</p>
                  <p className="text-xs leading-relaxed text-[#525B65]">
                    Kenali singkatan paket toko Anda, harga rentang, hingga struk belanja bahan tanpa mengetik ulang.
                  </p>
                </div>
              </div>

              <div
                data-reveal-item
                className="group ledger-card ledger-card-interactive flex items-start gap-3 p-3.5"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[#F0FDFA] text-[#0F766E] transition-colors duration-200 group-hover:bg-[#0F766E] group-hover:text-[#FFFFFF]">
                  <Camera className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#111827]">Anti Omzet Ganda QRIS</p>
                  <p className="text-xs leading-relaxed text-[#525B65]">
                    Foto bukti transfer otomatis dicocokkan ke tagihan belum bayar agar langsung melunasi nota lama.
                  </p>
                </div>
              </div>

              <div
                data-reveal-item
                className="group ledger-card ledger-card-interactive flex items-start gap-3 p-3.5"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[#F0FDFA] text-[#0F766E] transition-colors duration-200 group-hover:bg-[#0F766E] group-hover:text-[#FFFFFF]">
                  <BookOpenCheck className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#111827]">Tutup Kas Laci Tunai vs QRIS</p>
                  <p className="text-xs leading-relaxed text-[#525B65]">
                    Pisahkan uang tunai laci, pemasukan non-tunai, pengeluaran bahan, dan pantau cucian selesai &gt;3 hari.
                  </p>
                </div>
              </div>
            </RevealSequence>
          </section>

          {/* Panel kanan — kartu autentikasi nyata (Google OAuth & Email/Sandi) */}
          <section className="lg:col-span-6">
            <motion.div
              initial={false}
              animate={
                contentReady
                  ? { opacity: 1, y: 0, scale: 1 }
                  : { opacity: 0, y: 24, scale: 0.985 }
              }
              transition={{ duration: 0.56, delay: 0.14, ease: EASE_OUT_EXPO }}
              className="ledger-card mx-auto w-full max-w-md p-5 sm:p-6"
            >
              {!envReady && (
                <div className="mb-4 flex items-start gap-2.5 rounded-[12px] border border-[#FEF3C7] bg-[#FEF3C7]/70 p-3 text-xs text-[#B45309]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Variabel lingkungan Frontend belum lengkap. Salin{" "}
                    <code className="font-semibold">frontend/.env.local.template</code> menjadi{" "}
                    <code className="font-semibold">frontend/.env.local</code> untuk menghubungkan Supabase & API.
                  </span>
                </div>
              )}

              {/* Tombol utama Google OAuth 2.0 PKCE */}
              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={isDisabled}
                className="press-feedback flex min-h-[52px] w-full items-center justify-center gap-3 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-4 text-sm font-semibold text-[#111827] shadow-2xs hover:border-[#0F766E]/45 hover:bg-[#F7F8F6] hover:shadow-xs disabled:cursor-not-allowed disabled:opacity-60"
              >
                {googleLoading ? (
                  <Loader2 className="h-5 w-5 animate-spin text-[#0F766E]" />
                ) : (
                  <GoogleGlyph />
                )}
                <span>Lanjutkan dengan Google</span>
              </button>

              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-[#E5E7E2]" />
                <span className="text-xs font-medium text-[#525B65]">atau dengan email</span>
                <div className="h-px flex-1 bg-[#E5E7E2]" />
              </div>

              {/* Segmented Tab Masuk / Daftar (layoutId geser halus) */}
              <div
                role="tablist"
                aria-label="Pilih masuk atau daftar akun"
                className="grid grid-cols-2 rounded-[12px] border border-[#E5E7E2] bg-[#F7F8F6] p-1"
              >
                {(
                  [
                    { id: "login", label: "Masuk" },
                    { id: "register", label: "Daftar Baru" },
                  ] as const
                ).map((tab) => {
                  const active = mode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => handleModeSwitch(tab.id)}
                      className={`relative min-h-[44px] rounded-[9px] text-sm font-semibold transition-colors ${active ? "text-[#0F766E]" : "text-[#525B65] hover:text-[#111827]"
                        }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="auth-mode-pill"
                          transition={SPRING_TAB}
                          aria-hidden="true"
                          className="absolute inset-0 rounded-[9px] bg-[#FFFFFF] shadow-xs"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2.5 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/70 p-3 text-xs leading-relaxed text-[#B91C1C]"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {errorMessage}
                    {cooldownSeconds > 0 ? ` (${cooldownSeconds} dtk)` : ""}
                  </span>
                </div>
              )}

              {infoMessage && (
                <div
                  role="status"
                  className="mt-4 flex items-start gap-2.5 rounded-[12px] border border-[#DCFCE7] bg-[#DCFCE7]/70 p-3 text-xs leading-relaxed text-[#15803D]"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{infoMessage}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-4 space-y-3.5" noValidate>
                <AnimatePresence initial={false}>
                  {mode === "register" && (
                    <motion.div
                      key="register-shop-name"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={EXPAND_TRANSITION}
                      className="overflow-hidden"
                    >
                      <label
                        htmlFor="auth-shop-name"
                        className="mb-1.5 block text-xs font-semibold text-[#111827]"
                      >
                        Nama Usaha Laundry <span className="text-[#BE123C]">*</span>
                      </label>
                      <input
                        id="auth-shop-name"
                        type="text"
                        required
                        maxLength={120}
                        value={shopName}
                        onChange={(e) => setShopName(e.target.value)}
                        placeholder="Masukkan nama usaha laundry"
                        autoComplete="organization"
                        className="min-h-[48px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3.5 text-sm text-[#111827] placeholder:text-[#525B65]/60 transition-[border-color,box-shadow] duration-150 focus:border-[#0F766E] focus:ring-4 focus:ring-[#0F766E]/10 focus:outline-none"
                      />
                    </motion.div>
                  )}
                </AnimatePresence>

                <div>
                  <label
                    htmlFor="auth-email"
                    className="mb-1.5 block text-xs font-semibold text-[#111827]"
                  >
                    Email <span className="text-[#BE123C]">*</span>
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Masukkan alamat email"
                    autoComplete="email"
                    inputMode="email"
                    className="min-h-[48px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3.5 text-sm text-[#111827] placeholder:text-[#525B65]/60 transition-[border-color,box-shadow] duration-150 focus:border-[#0F766E] focus:ring-4 focus:ring-[#0F766E]/10 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="mb-1.5 block text-xs font-semibold text-[#111827]"
                  >
                    Kata Sandi <span className="text-[#BE123C]">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={mode === "register" ? 6 : 1}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === "register" ? "Minimal 6 karakter" : "Masukkan kata sandi"}
                      autoComplete={mode === "register" ? "new-password" : "current-password"}
                      className="min-h-[48px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] py-2 pr-12 pl-3.5 text-sm text-[#111827] placeholder:text-[#525B65]/60 transition-[border-color,box-shadow] duration-150 focus:border-[#0F766E] focus:ring-4 focus:ring-[#0F766E]/10 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? "Sembunyikan kata sandi" : "Lihat kata sandi"}
                      className="absolute top-1/2 right-1 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-[10px] text-[#525B65] hover:bg-[#F7F8F6]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <AnimatePresence initial={false}>
                  {mode === "register" && (
                    <motion.div
                      key="register-wa-field"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={EXPAND_TRANSITION}
                      className="overflow-hidden"
                    >
                      <label
                        htmlFor="auth-wa"
                        className="mb-1.5 block text-xs font-semibold text-[#111827]"
                      >
                        Nomor WhatsApp Toko{" "}
                        <span className="font-normal text-[#525B65]">(opsional)</span>
                      </label>
                      <input
                        id="auth-wa"
                        type="tel"
                        inputMode="tel"
                        maxLength={32}
                        value={waNumber}
                        onChange={(e) => setWaNumber(e.target.value)}
                        placeholder="Format 08... atau 628..."
                        autoComplete="tel"
                        className="num-tabular min-h-[48px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3.5 text-sm text-[#111827] placeholder:text-[#525B65]/60 transition-[border-color,box-shadow] duration-150 focus:border-[#0F766E] focus:ring-4 focus:ring-[#0F766E]/10 focus:outline-none"
                      />
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[#525B65]">
                        Pendaftaran otomatis menyiapkan profil toko dan 6 preset daftar harga standar laundry.
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>

                <button
                  type="submit"
                  disabled={isDisabled}
                  className="press-feedback mt-2 flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[12px] bg-[#0F766E] px-4 text-sm font-semibold text-[#FFFFFF] hover:bg-[#115E59] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-5 w-5 animate-spin" />}
                  <span>
                    {mode === "login"
                      ? "Masuk ke Buku Kas"
                      : "Buat Akun & Siapkan Toko"}
                  </span>
                </button>
              </form>

              <div className="mt-5 flex items-center gap-2 border-t border-[#E5E7E2] pt-4 text-xs text-[#525B65]">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#0F766E]" />
                <span>Data kas dan foto nota terisolasi khusus untuk akun toko Anda.</span>
              </div>
            </motion.div>
          </section>
        </div>
      </main>
    </>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div
          aria-label="Memuat CatatResik"
          className="min-h-dvh bg-[#F7F8F6]"
        />
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
