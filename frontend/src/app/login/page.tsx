"use client";

import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";

import { AuthSplashScreen } from "@/components/AuthSplashScreen";
import { BrandMark } from "@/components/BrandMark";
import { LaundryBubblesBackground } from "@/components/LaundryBubblesBackground";
import {
  ApiError,
  getAuthMe,
  loginWithEmail,
  registerWithEmail,
  syncSupabaseSession,
} from "@/lib/api-client";
import { isApiConfigured, isSupabaseConfigured, resolveAppOrigin } from "@/lib/env";
import { sanitizeNextPath } from "@/lib/security";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type AuthMode = "login" | "register";
type SplashPhase = "playing" | "landed" | "done";

const LOGIN_LAUNDRY_IMAGE = "/images/auth-laundry-login.jpg";
const REGISTER_LAUNDRY_IMAGE = "/images/auth-laundry-register.jpg";
const PRELOAD_AUTH_ASSETS = [
  "/icons/catatresik-logo.svg",
  LOGIN_LAUNDRY_IMAGE,
  REGISTER_LAUNDRY_IMAGE,
] as const;

const INPUT_GLASS_CLASS =
  "auth-input-glass min-h-[46px] w-full rounded-[12px] border border-[#D4DDD9] bg-white/95 px-3.5 text-sm text-[#111827] placeholder:text-[#525B65]/65 shadow-[inset_0_1px_2px_rgba(15,23,42,0.03)] focus:border-[#0F766E] focus:bg-white focus:ring-4 focus:ring-[#0F766E]/12 focus:outline-none";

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

interface GoogleAuthButtonProps {
  label: string;
  loading: boolean;
  disabled: boolean;
  onClick: () => void;
}

function GoogleAuthButton({ label, loading, disabled, onClick }: GoogleAuthButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="auth-google-btn flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2.5 rounded-[12px] border border-[#D8E1DD] bg-white px-4 text-sm font-semibold text-[#111827] shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] disabled:cursor-not-allowed disabled:opacity-60"
    >
      {loading ? <Loader2 className="h-5 w-5 animate-spin text-[#0F766E]" /> : <GoogleGlyph />}
      <span>{label}</span>
    </button>
  );
}

interface AuthFeedbackBannersProps {
  envReady: boolean;
  errorMessage: string | null;
  infoMessage: string | null;
  cooldownSeconds: number;
}

function AuthFeedbackBanners({
  envReady,
  errorMessage,
  infoMessage,
  cooldownSeconds,
}: AuthFeedbackBannersProps) {
  if (envReady && !errorMessage && !infoMessage) return null;

  return (
    <div className="space-y-2.5">
      {!envReady && (
        <div className="flex items-start gap-2.5 rounded-[12px] border border-[#FDE68A] bg-[#FEF3C7]/90 p-3 text-xs leading-relaxed text-[#B45309]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Layanan CatatResik sedang belum siap digunakan saat ini. Mohon coba kembali beberapa saat lagi.
          </span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-[12px] border border-[#FECACA] bg-[#FEE2E2]/92 p-3 text-xs leading-relaxed text-[#B91C1C]"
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
          className="flex items-start gap-2.5 rounded-[12px] border border-[#BBF7D0] bg-[#DCFCE7]/92 p-3 text-xs leading-relaxed text-[#15803D]"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{infoMessage}</span>
        </div>
      )}
    </div>
  );
}

interface BrandLockupPlaqueProps {
  logoRef: RefObject<HTMLDivElement | null>;
  logoSize: number;
  showRealLogo: boolean;
}

function BrandLockupPlaque({ logoRef, logoSize, showRealLogo }: BrandLockupPlaqueProps) {
  return (
    <div className="auth-brand-plaque inline-flex max-w-full items-center gap-2.5 rounded-[20px] border border-white/95 bg-white/94 px-3.5 py-2 shadow-[0_14px_34px_-14px_rgba(4,47,46,0.42),inset_0_1px_0_rgba(255,255,255,1)] sm:gap-3 sm:px-4 sm:py-2.5 sm:pr-5">
      <div
        ref={logoRef}
        className={`shrink-0 ${showRealLogo ? "opacity-100" : "opacity-0"}`}
      >
        <BrandMark size={logoSize} />
      </div>
      <div className="flex min-w-0 items-center gap-2.5 text-left sm:gap-3">
        <span aria-hidden="true" className="h-7 w-px shrink-0 bg-[#0F766E]/20" />
        <div className="min-w-0 space-y-0.5">
          <p className="truncate text-xs font-semibold tracking-tight text-[#0F766E]">
            Buku Kas UMKM Laundry
          </p>
          <p className="truncate text-[11px] font-medium text-[#475569]">
            Suara &amp; Foto Nota Otomatis
          </p>
        </div>
      </div>
    </div>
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
  const authBusyRef = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  const envReady = isSupabaseConfigured() && isApiConfigured();
  const nextPath = sanitizeNextPath(searchParams.get("next"));
  const hasAuthNoticeParam = Boolean(searchParams.get("reason") || searchParams.get("error"));
  const desktopBrandAnchorRef = useRef<HTMLDivElement | null>(null);
  const mobileBrandAnchorRef = useRef<HTMLDivElement | null>(null);
  const cardContainerRef = useRef<HTMLDivElement | null>(null);
  const [splashPhase, setSplashPhase] = useState<SplashPhase>(() =>
    !hasShownAuthSplash && !hasAuthNoticeParam ? "playing" : "done",
  );

  // Pra-dekode aset visual logo & foto laundry agar klik pertama Double-Slider bebas jeda decode gambar.
  useEffect(() => {
    if (typeof window === "undefined") return;
    PRELOAD_AUTH_ASSETS.forEach((src) => {
      const img = new window.Image();
      img.decoding = "async";
      img.src = src;
      if (typeof img.decode === "function") {
        img.decode().catch(() => {});
      }
    });
  }, []);

  // Ambil target jangkar logo yang aktif tepat saat docking (selalu presisi meski layar di-resize).
  const getTargetLogoEl = useCallback((): HTMLDivElement | null => {
    const desktopEl = desktopBrandAnchorRef.current;
    if (desktopEl && desktopEl.getBoundingClientRect().width > 0) {
      return desktopEl;
    }
    const mobileEl = mobileBrandAnchorRef.current;
    if (mobileEl && mobileEl.getBoundingClientRect().width > 0) {
      return mobileEl;
    }
    return null;
  }, []);

  // Tidak memicu setState di tengah penerbangan logo agar 60/120fps bebas jank/re-render.
  const handleDockStart = useCallback(() => { }, []);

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
    if (nextMode === mode || submitting || googleLoading) return;
    setMode(nextMode);
    setErrorMessage(null);
    setInfoMessage(null);
  };

  const handleGoogleLogin = async () => {
    if (authBusyRef.current || submitting || googleLoading || cooldownSeconds > 0) return;
    setErrorMessage(null);
    setInfoMessage(null);

    if (!isSupabaseConfigured()) {
      setErrorMessage("Layanan masuk dengan Google sedang belum tersedia saat ini. Silakan coba lagi nanti.");
      return;
    }

    authBusyRef.current = true;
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
        setErrorMessage("Gagal membuka halaman masuk Google. Silakan coba lagi atau masuk dengan email.");
        authBusyRef.current = false;
        setGoogleLoading(false);
      }
    } catch {
      setErrorMessage("Tidak dapat terhubung ke layanan Google. Periksa koneksi internet Anda lalu coba lagi.");
      authBusyRef.current = false;
      setGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>, submitMode: AuthMode) => {
    e.preventDefault();
    if (authBusyRef.current || submitting || googleLoading || cooldownSeconds > 0) return;

    setErrorMessage(null);
    setInfoMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage("Email dan kata sandi wajib diisi.");
      return;
    }

    if (submitMode === "register") {
      if (!shopName.trim()) {
        setErrorMessage("Nama usaha laundry wajib diisi.");
        return;
      }
      if (password.length < 6) {
        setErrorMessage("Kata sandi minimal 6 karakter.");
        return;
      }
    }

    authBusyRef.current = true;
    setSubmitting(true);
    try {
      if (submitMode === "register") {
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
      authBusyRef.current = false;
      setSubmitting(false);
    }
  };

  const isRegister = mode === "register";
  const isDisabled = submitting || googleLoading || cooldownSeconds > 0;
  const showSplashOverlay = splashPhase !== "done";
  const showRealLogo = splashPhase === "landed" || splashPhase === "done";

  return (
    <>
      {showSplashOverlay && (
        <AuthSplashScreen
          getTargetLogoEl={getTargetLogoEl}
          cardContainerRef={cardContainerRef}
          onDockStart={handleDockStart}
          onLogoLanded={handleLogoLanded}
          onComplete={handleSplashComplete}
        />
      )}

      <main
        aria-hidden={splashPhase === "playing"}
        className="relative flex min-h-dvh flex-col items-center justify-center overflow-x-clip bg-[#EFF4F2] px-3.5 py-5 sm:px-6 sm:py-8"
      >
        {/* Latar atmosfer terang studio laundry bebas live Gaussian blur (0ms GPU overhead, mulus di semua perangkat) */}
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
          <div
            className="absolute inset-0"
            style={{
              backgroundImage:
                "radial-gradient(ellipse 68% 60% at 14% 16%, rgba(15, 118, 110, 0.14) 0%, transparent 65%), radial-gradient(ellipse 64% 58% at 86% 84%, rgba(20, 184, 166, 0.13) 0%, transparent 66%), linear-gradient(135deg, #F6F9F8 0%, #EAF3F0 52%, #E1ECE8 100%)",
            }}
          />
          <div
            className="auth-slider-photo absolute inset-0"
            style={{
              opacity: isRegister ? 1 : 0,
              backgroundImage:
                "radial-gradient(ellipse 68% 60% at 84% 18%, rgba(15, 118, 110, 0.13) 0%, transparent 65%), radial-gradient(ellipse 64% 58% at 16% 84%, rgba(217, 198, 165, 0.22) 0%, transparent 66%), linear-gradient(135deg, #F8F7F3 0%, #EEF4F1 54%, #E3ECE8 100%)",
            }}
          />
          {/* SATU lapisan gelembung sabun tunggal untuk Splash Screen & halaman Registrasi (zero duplikasi GPU) */}
          <LaundryBubblesBackground interactiveParallax={splashPhase === "done"} />
        </div>

        {/* Panggung tunggal Double-Slider sudah terposisi tepat di koordinat final (zero drift saat docking) */}
        <div
          ref={cardContainerRef}
          data-auth-card-initial={splashPhase === "playing" ? "hidden" : undefined}
          className="relative z-20 w-full max-w-[460px] will-change-[opacity] md:max-w-[960px]"
        >
          <section
            aria-label="Autentikasi CatatResik"
            className="auth-glass-shell relative w-full overflow-hidden rounded-[26px] md:rounded-[30px]"
          >
            {/* Header Visual Glassmorphism + Logo Terintegrasi khusus Mobile & Tablet kecil (< 768px) */}
            <div className="relative min-h-[256px] w-full overflow-hidden bg-[#053531] md:hidden">
              {/* Foto dasar permanen opaque (zero tembus latar saat crossfade) */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={LOGIN_LAUNDRY_IMAGE}
                alt="Tumpukan handuk dan pakaian laundry rapi"
                decoding="sync"
                fetchPriority="high"
                className="absolute inset-0 h-full w-full object-cover object-center"
              />
              {/* Foto lapisan atas crossfade mulus + zoom mikro GPU */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={REGISTER_LAUNDRY_IMAGE}
                alt="Pakaian linen terlipat dan keranjang handuk laundry"
                decoding="sync"
                className="auth-slider-photo absolute inset-0 h-full w-full object-cover object-center"
                style={{
                  opacity: isRegister ? 1 : 0,
                  transform: isRegister ? "scale3d(1, 1, 1)" : "scale3d(1.04, 1.04, 1)",
                }}
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-b from-[#042F2E]/45 via-[#064E47]/56 to-[#042F2E]/86"
              />

              <div className="relative z-10 flex h-full flex-col justify-between gap-4 p-4 sm:p-5">
                {/* Logo CatatResik terintegrasi langsung di dalam kartu auth (Mobile) */}
                <div className="flex justify-center">
                  <BrandLockupPlaque
                    logoRef={mobileBrandAnchorRef}
                    logoSize={46}
                    showRealLogo={showRealLogo}
                  />
                </div>

                {/* Teks judul bertumpuk GPU (tanpa unmount/mount) */}
                <div className="grid text-center">
                  <div
                    aria-hidden={isRegister}
                    className="auth-slider-copy col-start-1 row-start-1"
                    style={{
                      opacity: isRegister ? 0 : 1,
                      transform: isRegister
                        ? "translate3d(-14px, 0, 0)"
                        : "translate3d(0px, 0, 0)",
                    }}
                  >
                    <h2 className="text-lg font-bold tracking-tight text-white">
                      Catat Cucian Lebih Cepat
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-white/85">
                      Suara, foto nota, anti omzet ganda QRIS, &amp; tutup kas.
                    </p>
                  </div>
                  <div
                    aria-hidden={!isRegister}
                    className="auth-slider-copy col-start-1 row-start-1"
                    style={{
                      opacity: isRegister ? 1 : 0,
                      transform: isRegister
                        ? "translate3d(0px, 0, 0)"
                        : "translate3d(14px, 0, 0)",
                    }}
                  >
                    <h2 className="text-lg font-bold tracking-tight text-white">
                      Siapkan Akun Toko Anda
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-white/85">
                      Otomatis siap dengan 6 preset harga standar laundry.
                    </p>
                  </div>
                </div>

                {/* Switcher Masuk | Daftar Baru (Mobile — murni GPU translate3d tanpa layout-projection jank) */}
                <div
                  role="tablist"
                  aria-label="Pilih masuk atau daftar akun"
                  className="relative grid grid-cols-2 rounded-full border border-white/35 bg-[#042F2E]/55 p-1"
                >
                  <span
                    aria-hidden="true"
                    className="auth-mobile-pill-track pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-full bg-white shadow-sm"
                    style={{
                      transform: isRegister ? "translate3d(100%, 0, 0)" : "translate3d(0%, 0, 0)",
                    }}
                  />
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
                        className={`relative z-10 min-h-[44px] cursor-pointer rounded-full text-xs font-semibold transition-colors duration-200 ${active ? "text-[#064E47]" : "text-white/90 hover:text-white"
                          }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Area Double-Slider Utama (1 kolom di HP, 2 kolom 50/50 di Tablet/Desktop >= 768px) */}
            <div className="relative grid grid-cols-1 md:min-h-[636px] md:grid-cols-2">
              {/* ================= PANEL KIRI: FORM MASUK (LOGIN) ================= */}
              <div
                aria-hidden={isRegister}
                inert={isRegister ? true : undefined}
                className={`relative overflow-hidden ${isRegister ? "hidden md:flex" : "flex"} flex-col justify-center`}
              >
                {/* Gambar pakaian laundry lembut di balik tabir kaca terang Form Masuk (zero live blur) */}
                <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={LOGIN_LAUNDRY_IMAGE}
                    alt=""
                    decoding="async"
                    className="h-full w-full object-cover object-bottom opacity-[0.13]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-br from-white/92 via-white/88 to-[#F0FDFA]/90" />
                </div>

                <div
                  className="auth-slider-form relative z-10 flex h-full flex-col justify-center p-5 sm:p-6 md:p-8 lg:p-10"
                  style={{
                    opacity: isRegister ? 0 : 1,
                    transform: isRegister
                      ? "translate3d(24px, 0, 0)"
                      : "translate3d(0px, 0, 0)",
                  }}
                >
                  <div className="mb-5 space-y-1">
                    <h1 className="text-2xl font-bold tracking-tight text-[#111827] sm:text-[26px]">
                      Masuk ke CatatResik
                    </h1>
                    <p className="text-xs leading-relaxed text-[#525B65] sm:text-[13px]">
                      Lanjutkan pencatatan cucian, arsip bukti nota, dan tutup kas toko Anda.
                    </p>
                  </div>

                  {!isRegister && (
                    <div className="mb-4">
                      <AuthFeedbackBanners
                        envReady={envReady}
                        errorMessage={errorMessage}
                        infoMessage={infoMessage}
                        cooldownSeconds={cooldownSeconds}
                      />
                    </div>
                  )}

                  <GoogleAuthButton
                    label="Lanjutkan dengan Google"
                    loading={googleLoading}
                    disabled={isDisabled}
                    onClick={handleGoogleLogin}
                  />

                  <div className="my-4 flex items-center gap-3">
                    <div className="h-px flex-1 bg-[#D6E0DC]" />
                    <span className="text-xs font-medium text-[#525B65]">atau masuk dengan email</span>
                    <div className="h-px flex-1 bg-[#D6E0DC]" />
                  </div>

                  <form onSubmit={(e) => handleSubmit(e, "login")} className="space-y-3.5" noValidate>
                    <div>
                      <label
                        htmlFor="login-email"
                        className="mb-1.5 block text-xs font-semibold text-[#111827]"
                      >
                        Email <span className="text-[#BE123C]">*</span>
                      </label>
                      <input
                        id="login-email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="Masukkan alamat email"
                        autoComplete="email"
                        inputMode="email"
                        className={INPUT_GLASS_CLASS}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="login-password"
                        className="mb-1.5 block text-xs font-semibold text-[#111827]"
                      >
                        Kata Sandi <span className="text-[#BE123C]">*</span>
                      </label>
                      <div className="relative">
                        <input
                          id="login-password"
                          type={showPassword ? "text" : "password"}
                          required
                          minLength={1}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Masukkan kata sandi"
                          autoComplete="current-password"
                          className={`${INPUT_GLASS_CLASS} py-2 pr-12`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? "Sembunyikan kata sandi" : "Lihat kata sandi"}
                          className="absolute top-1/2 right-0.5 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[10px] text-[#525B65] transition-colors hover:bg-[#F0FDFA] hover:text-[#0F766E]"
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isDisabled}
                      className="auth-cta-primary mt-2 flex min-h-[50px] w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-[#0F766E] px-6 text-sm font-semibold text-white shadow-[0_12px_28px_-12px_rgba(15,118,110,0.65)] hover:bg-[#115E59] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {submitting && !isRegister && <Loader2 className="h-5 w-5 animate-spin" />}
                      <span>Masuk ke Buku Kas</span>
                    </button>
                  </form>

                  <div className="mt-5 flex items-center gap-2 border-t border-[#DDE5E2]/80 pt-3.5 text-xs text-[#525B65]">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-[#0F766E]" />
                    <span>Data kas dan foto nota tersimpan aman khusus untuk akun toko Anda.</span>
                  </div>

                  {/* Tautan pindah cepat di Mobile */}
                  <p className="mt-4 text-center text-xs text-[#525B65] md:hidden">
                    Belum punya akun toko?{" "}
                    <button
                      type="button"
                      onClick={() => handleModeSwitch("register")}
                      className="font-semibold text-[#0F766E] underline-offset-2 hover:underline"
                    >
                      Daftar Baru
                    </button>
                  </p>
                </div>
              </div>

              {/* ================= PANEL KANAN: FORM DAFTAR (REGISTER) ================= */}
              <div
                aria-hidden={!isRegister}
                inert={!isRegister ? true : undefined}
                className={`relative overflow-hidden ${isRegister ? "flex" : "hidden md:flex"} flex-col justify-center`}
              >
                {/* Gambar pakaian laundry lembut di balik tabir kaca terang Form Daftar (zero live blur) */}
                <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={REGISTER_LAUNDRY_IMAGE}
                    alt=""
                    decoding="async"
                    className="h-full w-full object-cover object-bottom opacity-[0.15]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-br from-white/92 via-white/88 to-[#F0FDFA]/90" />
                </div>

                <div
                  className="auth-slider-form relative z-10 flex h-full flex-col justify-center p-5 sm:p-6 md:p-8 lg:p-10"
                  style={{
                    opacity: isRegister ? 1 : 0,
                    transform: isRegister
                      ? "translate3d(0px, 0, 0)"
                      : "translate3d(-24px, 0, 0)",
                  }}
                >
                  <div className="mb-4 space-y-1">
                    <h2 className="text-2xl font-bold tracking-tight text-[#111827] sm:text-[26px]">
                      Daftar Akun Toko
                    </h2>
                    <p className="text-xs leading-relaxed text-[#525B65] sm:text-[13px]">
                      Otomatis menyiapkan profil toko dan 6 preset daftar harga standar laundry.
                    </p>
                  </div>

                  {isRegister && (
                    <div className="mb-3.5">
                      <AuthFeedbackBanners
                        envReady={envReady}
                        errorMessage={errorMessage}
                        infoMessage={infoMessage}
                        cooldownSeconds={cooldownSeconds}
                      />
                    </div>
                  )}

                  <GoogleAuthButton
                    label="Daftar Cepat dengan Google"
                    loading={googleLoading}
                    disabled={isDisabled}
                    onClick={handleGoogleLogin}
                  />

                  <div className="my-3.5 flex items-center gap-3">
                    <div className="h-px flex-1 bg-[#D6E0DC]" />
                    <span className="text-xs font-medium text-[#525B65]">atau isi data toko</span>
                    <div className="h-px flex-1 bg-[#D6E0DC]" />
                  </div>

                  <form onSubmit={(e) => handleSubmit(e, "register")} className="space-y-3" noValidate>
                    <div>
                      <label
                        htmlFor="register-shop-name"
                        className="mb-1 block text-xs font-semibold text-[#111827]"
                      >
                        Nama Usaha Laundry <span className="text-[#BE123C]">*</span>
                      </label>
                      <input
                        id="register-shop-name"
                        type="text"
                        required
                        maxLength={120}
                        value={shopName}
                        onChange={(e) => setShopName(e.target.value)}
                        placeholder="Masukkan nama usaha laundry"
                        autoComplete="organization"
                        className={INPUT_GLASS_CLASS}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="register-email"
                        className="mb-1 block text-xs font-semibold text-[#111827]"
                      >
                        Email <span className="text-[#BE123C]">*</span>
                      </label>
                      <input
                        id="register-email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="Masukkan alamat email"
                        autoComplete="email"
                        inputMode="email"
                        className={INPUT_GLASS_CLASS}
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2">
                      <div>
                        <label
                          htmlFor="register-password"
                          className="mb-1 block text-xs font-semibold text-[#111827]"
                        >
                          Kata Sandi <span className="text-[#BE123C]">*</span>
                        </label>
                        <div className="relative">
                          <input
                            id="register-password"
                            type={showPassword ? "text" : "password"}
                            required
                            minLength={6}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Minimal 6 karakter"
                            autoComplete="new-password"
                            className={`${INPUT_GLASS_CLASS} py-2 pr-12`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((prev) => !prev)}
                            aria-label={showPassword ? "Sembunyikan kata sandi" : "Lihat kata sandi"}
                            className="absolute top-1/2 right-0.5 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[10px] text-[#525B65] transition-colors hover:bg-[#F0FDFA] hover:text-[#0F766E]"
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="register-wa"
                          className="mb-1 block text-xs font-semibold text-[#111827]"
                        >
                          WhatsApp Toko{" "}
                          <span className="font-normal text-[#525B65]">(opsional)</span>
                        </label>
                        <input
                          id="register-wa"
                          type="tel"
                          inputMode="tel"
                          maxLength={32}
                          value={waNumber}
                          onChange={(e) => setWaNumber(e.target.value)}
                          placeholder="08... atau 628..."
                          autoComplete="tel"
                          className={`num-tabular ${INPUT_GLASS_CLASS}`}
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isDisabled}
                      className="auth-cta-primary mt-1.5 flex min-h-[50px] w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-[#0F766E] px-6 text-sm font-semibold text-white shadow-[0_12px_28px_-12px_rgba(15,118,110,0.65)] hover:bg-[#115E59] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {submitting && isRegister && <Loader2 className="h-5 w-5 animate-spin" />}
                      <span>Buat Akun &amp; Siapkan Toko</span>
                    </button>
                  </form>

                  <div className="mt-4 flex items-center gap-2 border-t border-[#DDE5E2]/80 pt-3 text-xs text-[#525B65]">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-[#0F766E]" />
                    <span>Setiap toko memiliki ruang catatan pribadi yang aman dan terpisah.</span>
                  </div>

                  {/* Tautan pindah cepat di Mobile */}
                  <p className="mt-4 text-center text-xs text-[#525B65] md:hidden">
                    Sudah punya akun toko?{" "}
                    <button
                      type="button"
                      onClick={() => handleModeSwitch("login")}
                      className="font-semibold text-[#0F766E] underline-offset-2 hover:underline"
                    >
                      Masuk Sekarang
                    </button>
                  </p>
                </div>
              </div>

              {/* ================= DESKTOP SLIDING VISUAL GLASSMORPHISM OVERLAY (GPU 60/120fps) ================= */}
              <aside
                aria-label={isRegister ? "Kembali ke halaman masuk" : "Pindah ke halaman daftar"}
                className="auth-slider-overlay absolute inset-y-0 left-0 z-20 hidden w-1/2 overflow-hidden border-x border-white/40 bg-[#053531] shadow-[0_0_48px_rgba(4,47,46,0.24)] md:block"
                style={{
                  transform: isRegister ? "translate3d(0%, 0, 0)" : "translate3d(100%, 0, 0)",
                }}
              >
                {/* Foto Pakaian Laundry Dasar (Mode Login): selalu opaque 100% agar bebas tembus/flicker saat slide */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={LOGIN_LAUNDRY_IMAGE}
                  alt="Handuk terlipat rapi dan kemeja bersih di studio laundry"
                  decoding="sync"
                  fetchPriority="high"
                  className="absolute inset-0 h-full w-full object-cover object-center"
                />

                {/* Foto Pakaian Laundry Lapisan Atas (Mode Register): pure GPU opacity crossfade + halus Ken-Burns */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={REGISTER_LAUNDRY_IMAGE}
                  alt="Lipatan pakaian linen bersih dan keranjang anyaman handuk laundry"
                  decoding="sync"
                  className="auth-slider-photo absolute inset-0 h-full w-full object-cover object-center"
                  style={{
                    opacity: isRegister ? 1 : 0,
                    transform: isRegister ? "scale3d(1, 1, 1)" : "scale3d(1.04, 1.04, 1)",
                  }}
                />

                {/* Lapisan scrim deep-teal sinematik + pantulan cahaya kaca halus */}
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-b from-[#042F2E]/42 via-[#064E47]/48 to-[#042F2E]/80"
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0"
                  style={{
                    background:
                      "radial-gradient(circle at 22% 16%, rgba(255, 255, 255, 0.2) 0%, transparent 52%)",
                  }}
                />

                {/* Konten Overlay Glassmorphism bersih yang meluncur mulus di GPU */}
                <div className="relative z-10 flex h-full flex-col justify-between p-7 lg:p-9">
                  {/* Logo CatatResik terintegrasi langsung di dalam panel Double-Slider */}
                  <div className="flex justify-center">
                    <BrandLockupPlaque
                      logoRef={desktopBrandAnchorRef}
                      logoSize={54}
                      showRealLogo={showRealLogo}
                    />
                  </div>

                  {/* Kartu Glassmorphism Mengambang Utama — kedua teks tetap terpasang (zero unmount jank) */}
                  <div className="auth-glass-overlay-card my-auto grid rounded-[24px] px-7 py-8 text-center lg:px-8 lg:py-9">
                    <div
                      aria-hidden={isRegister}
                      inert={isRegister ? true : undefined}
                      className={`auth-slider-copy col-start-1 row-start-1 space-y-4 ${isRegister ? "pointer-events-none" : "pointer-events-auto"
                        }`}
                      style={{
                        opacity: isRegister ? 0 : 1,
                        transform: isRegister
                          ? "translate3d(-22px, 0, 0)"
                          : "translate3d(0px, 0, 0)",
                      }}
                    >
                      <h2 className="text-[27px] font-bold leading-tight tracking-tight text-white lg:text-[31px]">
                        Mulai Rapikan Buku Kas Anda
                      </h2>
                      <div aria-hidden="true" className="mx-auto h-px w-10 bg-white/35" />
                      <p className="mx-auto max-w-[270px] text-[13.5px] leading-relaxed text-white/88">
                        Belum punya akun toko? Daftar sekarang untuk mencatat pesanan lewat suara &amp;
                        foto nota hingga tutup kas harian.
                      </p>

                      <div className="pt-2.5">
                        <button
                          type="button"
                          onClick={() => handleModeSwitch("register")}
                          className="auth-glass-pill group inline-flex min-h-[48px] min-w-[200px] cursor-pointer items-center justify-center gap-2 rounded-full px-7 text-sm font-semibold text-white"
                        >
                          <span>Daftar Baru</span>
                          <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" />
                        </button>
                      </div>
                    </div>

                    <div
                      aria-hidden={!isRegister}
                      inert={!isRegister ? true : undefined}
                      className={`auth-slider-copy col-start-1 row-start-1 space-y-4 ${isRegister ? "pointer-events-auto" : "pointer-events-none"
                        }`}
                      style={{
                        opacity: isRegister ? 1 : 0,
                        transform: isRegister
                          ? "translate3d(0px, 0, 0)"
                          : "translate3d(22px, 0, 0)",
                      }}
                    >
                      <h2 className="text-[27px] font-bold leading-tight tracking-tight text-white lg:text-[31px]">
                        Sudah Punya Akun Toko?
                      </h2>
                      <div aria-hidden="true" className="mx-auto h-px w-10 bg-white/35" />
                      <p className="mx-auto max-w-[270px] text-[13.5px] leading-relaxed text-white/88">
                        Masuk kembali ke ruang kasir Anda untuk memantau antrean cucian, tagihan belum
                        bayar, arsip foto struk, dan saldo laci tunai.
                      </p>

                      <div className="pt-2.5">
                        <button
                          type="button"
                          onClick={() => handleModeSwitch("login")}
                          className="auth-glass-pill group inline-flex min-h-[48px] min-w-[200px] cursor-pointer items-center justify-center gap-2 rounded-full px-7 text-sm font-semibold text-white"
                        >
                          <ArrowLeft className="h-4 w-4 transition-transform duration-200 group-hover:-translate-x-1" />
                          <span>Masuk Sekarang</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Catatan kaki tipis dan tenang */}
                  <p className="text-center text-[11px] font-medium tracking-[0.01em] text-white/75">
                    Dirancang untuk operasional meja kasir UMKM laundry harian.
                  </p>
                </div>
              </aside>
            </div>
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
