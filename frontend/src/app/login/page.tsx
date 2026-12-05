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
import { AnimatePresence, motion } from "motion/react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";

import { AuthSplashScreen } from "@/components/AuthSplashScreen";
import { BrandMark } from "@/components/BrandMark";
import { SplitWords } from "@/components/SplitWords";
import {
  ApiError,
  getAuthMe,
  loginWithEmail,
  registerWithEmail,
  syncSupabaseSession,
} from "@/lib/api-client";
import { isApiConfigured, isSupabaseConfigured, resolveAppOrigin } from "@/lib/env";
import { EASE_OUT_EXPO, SPRING_TAB } from "@/lib/motion-presets";
import { sanitizeNextPath } from "@/lib/security";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type AuthMode = "login" | "register";
type SplashPhase = "playing" | "docking" | "landed" | "done";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

const LOGIN_LAUNDRY_IMAGE = "/images/auth-laundry-login.jpg";
const REGISTER_LAUNDRY_IMAGE = "/images/auth-laundry-register.jpg";

const SLIDER_TRANSITION = {
  duration: 0.72,
  ease: EASE_OUT_EXPO,
};

const INPUT_GLASS_CLASS =
  "min-h-[46px] w-full rounded-[12px] border border-[#D4DDD9] bg-white/86 px-3.5 text-sm text-[#111827] placeholder:text-[#525B65]/65 shadow-[inset_0_1px_2px_rgba(15,23,42,0.03)] backdrop-blur-sm transition-[border-color,box-shadow,background-color] duration-150 focus:border-[#0F766E] focus:bg-white focus:ring-4 focus:ring-[#0F766E]/12 focus:outline-none";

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
      className="press-feedback flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-[12px] border border-[#D8E1DD] bg-white/90 px-4 text-sm font-semibold text-[#111827] shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] backdrop-blur-sm hover:border-[#0F766E]/45 hover:bg-white hover:shadow-[0_6px_16px_-8px_rgba(15,118,110,0.18)] disabled:cursor-not-allowed disabled:opacity-60"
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
        <div className="flex items-start gap-2.5 rounded-[12px] border border-[#FDE68A] bg-[#FEF3C7]/85 p-3 text-xs leading-relaxed text-[#B45309] backdrop-blur-sm">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Variabel lingkungan Frontend belum lengkap. Salin{" "}
            <code className="font-semibold">frontend/.env.local.template</code> menjadi{" "}
            <code className="font-semibold">frontend/.env.local</code> untuk menghubungkan Supabase &amp; API.
          </span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-[12px] border border-[#FECACA] bg-[#FEE2E2]/88 p-3 text-xs leading-relaxed text-[#B91C1C] backdrop-blur-sm"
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
          className="flex items-start gap-2.5 rounded-[12px] border border-[#BBF7D0] bg-[#DCFCE7]/88 p-3 text-xs leading-relaxed text-[#15803D] backdrop-blur-sm"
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
  contentReady: boolean;
  showRealLogo: boolean;
}

function BrandLockupPlaque({
  logoRef,
  logoSize,
  contentReady,
  showRealLogo,
}: BrandLockupPlaqueProps) {
  return (
    <div className="relative inline-flex items-center gap-3 rounded-[20px] px-4 py-2.5 pr-5">
      <motion.div
        aria-hidden="true"
        initial={false}
        animate={contentReady ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.96 }}
        transition={{ duration: 0.42, delay: 0.06, ease: EASE_OUT_EXPO }}
        className="pointer-events-none absolute inset-0 rounded-[20px] border border-white/85 bg-white/86 shadow-[0_14px_34px_-14px_rgba(4,47,46,0.45),inset_0_1px_0_rgba(255,255,255,0.96)] backdrop-blur-xl"
      />
      <div
        ref={logoRef}
        className={`relative z-10 shrink-0 ${showRealLogo ? "opacity-100" : "opacity-0"}`}
      >
        <BrandMark
          size={logoSize}
          className="transition-transform duration-300 hover:scale-[1.04]"
        />
      </div>
      <motion.div
        initial={false}
        animate={contentReady ? { opacity: 1, x: 0 } : { opacity: 0, x: -8 }}
        transition={{ duration: 0.42, delay: 0.12, ease: EASE_OUT_EXPO }}
        className="relative z-10 flex items-center gap-3 text-left"
      >
        <span aria-hidden="true" className="h-7 w-px bg-[#0F766E]/20" />
        <div className="space-y-0.5">
          <p className="text-xs font-semibold tracking-tight text-[#0F766E]">
            Buku Kas UMKM Laundry
          </p>
          <p className="text-[11px] font-medium text-[#475569]">
            Suara &amp; Foto Nota Otomatis
          </p>
        </div>
      </motion.div>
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
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  const envReady = isSupabaseConfigured() && isApiConfigured();
  const nextPath = sanitizeNextPath(searchParams.get("next"));
  const hasAuthNoticeParam = Boolean(searchParams.get("reason") || searchParams.get("error"));
  const desktopBrandAnchorRef = useRef<HTMLDivElement | null>(null);
  const mobileBrandAnchorRef = useRef<HTMLDivElement | null>(null);
  const activeBrandAnchorRef = useRef<HTMLDivElement | null>(null);
  const [splashPhase, setSplashPhase] = useState<SplashPhase>(() =>
    !hasShownAuthSplash && !hasAuthNoticeParam ? "playing" : "done",
  );

  // Sinkronkan target pendaratan logo Splash agar presisi baik di Desktop (>=768px) maupun Mobile (<768px).
  useIsomorphicLayoutEffect(() => {
    const syncActiveAnchor = () => {
      const desktopEl = desktopBrandAnchorRef.current;
      const mobileEl = mobileBrandAnchorRef.current;
      if (desktopEl && desktopEl.getBoundingClientRect().width > 0) {
        activeBrandAnchorRef.current = desktopEl;
      } else if (mobileEl && mobileEl.getBoundingClientRect().width > 0) {
        activeBrandAnchorRef.current = mobileEl;
      }
    };
    syncActiveAnchor();
    window.addEventListener("resize", syncActiveAnchor);
    return () => window.removeEventListener("resize", syncActiveAnchor);
  }, []);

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
    if (nextMode === mode) return;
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

  const handleSubmit = async (e: FormEvent<HTMLFormElement>, submitMode: AuthMode) => {
    e.preventDefault();
    if (cooldownSeconds > 0) return;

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
      setSubmitting(false);
    }
  };

  const isRegister = mode === "register";
  const isDisabled = submitting || googleLoading || cooldownSeconds > 0;
  const showSplashOverlay = splashPhase !== "done";
  const contentReady = splashPhase !== "playing";
  const showRealLogo = splashPhase === "landed" || splashPhase === "done";

  return (
    <>
      {showSplashOverlay && (
        <AuthSplashScreen
          targetLogoRef={activeBrandAnchorRef}
          onDockStart={handleDockStart}
          onLogoLanded={handleLogoLanded}
          onComplete={handleSplashComplete}
        />
      )}

      <main
        aria-hidden={splashPhase === "playing"}
        className="relative flex min-h-dvh flex-col items-center justify-center overflow-x-clip bg-[#EEF4F2] px-3.5 py-5 sm:px-6 sm:py-8"
      >
        {/* Latar belakang ambien bertema pakaian laundry + lapisan kaca buram elegan */}
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
          <motion.img
            src={LOGIN_LAUNDRY_IMAGE}
            alt=""
            decoding="async"
            initial={false}
            animate={{
              opacity: isRegister ? 0 : 0.42,
              scale: isRegister ? 1.14 : 1.08,
            }}
            transition={SLIDER_TRANSITION}
            className="absolute inset-0 h-full w-full object-cover blur-2xl"
          />
          <motion.img
            src={REGISTER_LAUNDRY_IMAGE}
            alt=""
            decoding="async"
            initial={false}
            animate={{
              opacity: isRegister ? 0.46 : 0,
              scale: isRegister ? 1.08 : 1.14,
            }}
            transition={SLIDER_TRANSITION}
            className="absolute inset-0 h-full w-full object-cover blur-2xl"
          />
          {/* Tabir gradien terang teal-ivory agar Glassmorphism terasa mewah, bersih, dan nyaman di mata */}
          <div className="absolute inset-0 bg-gradient-to-br from-[#F7F9F7]/84 via-[#ECF6F3]/74 to-[#DCECE8]/82" />
          <div
            className="absolute -top-28 -left-24 h-80 w-80 rounded-full opacity-55 blur-3xl"
            style={{ background: "radial-gradient(circle, rgba(15, 118, 110, 0.22) 0%, transparent 72%)" }}
          />
          <div
            className="absolute -right-24 -bottom-28 h-96 w-96 rounded-full opacity-55 blur-3xl"
            style={{ background: "radial-gradient(circle, rgba(20, 184, 166, 0.2) 0%, transparent 72%)" }}
          />
        </div>

        {/* Panggung tunggal Double-Slider tanpa transform pada pembungkus luar agar pendaratan logo Splash 100% presisi */}
        <div className="relative z-10 w-full max-w-[460px] md:max-w-[960px]">
          {/* Double-Slider Glassmorphism Auth Shell */}
          <motion.section
            aria-label="Autentikasi CatatResik"
            initial={false}
            animate={{ opacity: contentReady ? 1 : 0 }}
            transition={{ duration: 0.38, delay: 0.02, ease: EASE_OUT_EXPO }}
            className="auth-glass-shell relative w-full overflow-hidden rounded-[26px] md:rounded-[30px]"
          >
            {/* Header Visual Glassmorphism + Logo Terintegrasi khusus Mobile & Tablet kecil (< 768px) */}
            <div className="relative min-h-[256px] w-full overflow-hidden md:hidden">
              <motion.img
                src={LOGIN_LAUNDRY_IMAGE}
                alt="Tumpukan handuk dan pakaian laundry rapi"
                decoding="async"
                initial={false}
                animate={{
                  opacity: isRegister ? 0 : 1,
                  scale: isRegister ? 1.08 : 1.01,
                }}
                transition={SLIDER_TRANSITION}
                className="absolute inset-0 h-full w-full object-cover object-center"
              />
              <motion.img
                src={REGISTER_LAUNDRY_IMAGE}
                alt="Pakaian linen terlipat dan keranjang handuk laundry"
                decoding="async"
                initial={false}
                animate={{
                  opacity: isRegister ? 1 : 0,
                  scale: isRegister ? 1.01 : 1.08,
                }}
                transition={SLIDER_TRANSITION}
                className="absolute inset-0 h-full w-full object-cover object-center"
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
                    contentReady={contentReady}
                    showRealLogo={showRealLogo}
                  />
                </div>

                <div className="text-center">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={`mobile-hero-${mode}`}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
                    >
                      <h2 className="text-lg font-bold tracking-tight text-white">
                        {isRegister ? "Siapkan Akun Toko Anda" : "Catat Cucian Lebih Cepat"}
                      </h2>
                      <p className="mt-1 text-xs leading-relaxed text-white/85">
                        {isRegister
                          ? "Otomatis siap dengan 6 preset harga standar laundry."
                          : "Suara, foto nota, anti omzet ganda QRIS, & tutup kas."}
                      </p>
                    </motion.div>
                  </AnimatePresence>
                </div>

                {/* Switcher Glassmorphism Masuk | Daftar Baru (Mobile) */}
                <div
                  role="tablist"
                  aria-label="Pilih masuk atau daftar akun"
                  className="grid grid-cols-2 rounded-full border border-white/30 bg-[#042F2E]/45 p-1 backdrop-blur-md"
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
                        className={`relative min-h-[44px] rounded-full text-xs font-semibold transition-colors ${active ? "text-[#064E47]" : "text-white/90 hover:text-white"
                          }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="auth-mobile-pill"
                            transition={SPRING_TAB}
                            aria-hidden="true"
                            className="absolute inset-0 rounded-full bg-white shadow-sm"
                          />
                        )}
                        <span className="relative z-10">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Area Double-Slider Utama (1 kolom di HP, 2 kolom 50/50 di Tablet/Desktop >= 768px) */}
            <div className="relative grid grid-cols-1 md:min-h-[632px] md:grid-cols-2">
              {/* ================= PANEL KIRI: FORM MASUK (LOGIN) ================= */}
              <div
                aria-hidden={isRegister}
                inert={isRegister ? true : undefined}
                className={`relative overflow-hidden ${isRegister ? "hidden md:flex" : "flex"} flex-col justify-center`}
              >
                {/* Gambar latar lembut bertema pakaian laundry di balik permukaan kaca Form Masuk */}
                <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={LOGIN_LAUNDRY_IMAGE}
                    alt=""
                    decoding="async"
                    className="h-full w-full scale-105 object-cover object-bottom opacity-[0.14] blur-[2px]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-br from-white/86 via-white/78 to-[#F0FDFA]/82 backdrop-blur-xl" />
                </div>

                <motion.div
                  initial={false}
                  animate={{
                    opacity: isRegister ? 0 : 1,
                    x: isRegister ? 28 : 0,
                  }}
                  transition={SLIDER_TRANSITION}
                  className="relative z-10 flex h-full flex-col justify-center p-5 sm:p-6 md:p-8 lg:p-10"
                >
                  <div className="mb-5 space-y-1">
                    {contentReady ? (
                      <SplitWords
                        key="login-heading-ready"
                        as="h1"
                        immediate
                        delay={0.14}
                        text="Masuk ke CatatResik"
                        className="text-2xl font-bold tracking-tight text-[#111827] sm:text-[26px]"
                      />
                    ) : (
                      <h1 className="text-2xl font-bold tracking-tight text-[#111827] opacity-0 sm:text-[26px]">
                        Masuk ke CatatResik
                      </h1>
                    )}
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
                      className="press-feedback mt-2 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full bg-[#0F766E] px-6 text-sm font-semibold text-white shadow-[0_12px_28px_-12px_rgba(15,118,110,0.65)] hover:bg-[#115E59] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {submitting && !isRegister && <Loader2 className="h-5 w-5 animate-spin" />}
                      <span>Masuk ke Buku Kas</span>
                    </button>
                  </form>

                  <div className="mt-5 flex items-center gap-2 border-t border-[#DDE5E2]/80 pt-3.5 text-xs text-[#525B65]">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-[#0F766E]" />
                    <span>Data kas dan foto nota terisolasi khusus untuk akun toko Anda.</span>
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
                </motion.div>
              </div>

              {/* ================= PANEL KANAN: FORM DAFTAR (REGISTER) ================= */}
              <div
                aria-hidden={!isRegister}
                inert={!isRegister ? true : undefined}
                className={`relative overflow-hidden ${isRegister ? "flex" : "hidden md:flex"} flex-col justify-center`}
              >
                {/* Gambar latar lembut bertema pakaian laundry di balik permukaan kaca Form Daftar */}
                <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={REGISTER_LAUNDRY_IMAGE}
                    alt=""
                    decoding="async"
                    className="h-full w-full scale-105 object-cover object-bottom opacity-[0.16] blur-[2px]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-br from-white/86 via-white/78 to-[#F0FDFA]/82 backdrop-blur-xl" />
                </div>

                <motion.div
                  initial={false}
                  animate={{
                    opacity: isRegister ? 1 : 0,
                    x: isRegister ? 0 : -28,
                  }}
                  transition={SLIDER_TRANSITION}
                  className="relative z-10 flex h-full flex-col justify-center p-5 sm:p-6 md:p-8 lg:p-10"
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
                      className="press-feedback mt-1.5 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full bg-[#0F766E] px-6 text-sm font-semibold text-white shadow-[0_12px_28px_-12px_rgba(15,118,110,0.65)] hover:bg-[#115E59] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {submitting && isRegister && <Loader2 className="h-5 w-5 animate-spin" />}
                      <span>Buat Akun &amp; Siapkan Toko</span>
                    </button>
                  </form>

                  <div className="mt-4 flex items-center gap-2 border-t border-[#DDE5E2]/80 pt-3 text-xs text-[#525B65]">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-[#0F766E]" />
                    <span>Setiap toko mendapat ruang data pribadi dengan isolasi penuh.</span>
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
                </motion.div>
              </div>

              {/* ================= DESKTOP SLIDING VISUAL GLASSMORPHISM OVERLAY ================= */}
              <motion.aside
                aria-label={isRegister ? "Kembali ke halaman masuk" : "Pindah ke halaman daftar"}
                initial={false}
                animate={{ x: isRegister ? "0%" : "100%" }}
                transition={SLIDER_TRANSITION}
                className="absolute inset-y-0 left-0 z-20 hidden w-1/2 overflow-hidden border-x border-white/35 shadow-[0_0_54px_rgba(4,47,46,0.28)] md:block"
              >
                {/* Foto Pakaian Laundry — Mode Login (Kanan): handuk terlipat & kemeja gantung rapi */}
                <motion.img
                  src={LOGIN_LAUNDRY_IMAGE}
                  alt="Handuk terlipat rapi dan kemeja bersih di studio laundry"
                  decoding="async"
                  initial={false}
                  animate={{
                    opacity: isRegister ? 0 : 1,
                    scale: isRegister ? 1.09 : 1.01,
                    x: isRegister ? -20 : 0,
                  }}
                  transition={SLIDER_TRANSITION}
                  className="absolute inset-0 h-full w-full object-cover object-center"
                />

                {/* Foto Pakaian Laundry — Mode Register (Kiri): pakaian linen & keranjang handuk gulung */}
                <motion.img
                  src={REGISTER_LAUNDRY_IMAGE}
                  alt="Lipatan pakaian linen bersih dan keranjang anyaman handuk laundry"
                  decoding="async"
                  initial={false}
                  animate={{
                    opacity: isRegister ? 1 : 0,
                    scale: isRegister ? 1.01 : 1.09,
                    x: isRegister ? 0 : 20,
                  }}
                  transition={SLIDER_TRANSITION}
                  className="absolute inset-0 h-full w-full object-cover object-center"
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
                      "radial-gradient(circle at 22% 16%, rgba(255, 255, 255, 0.22) 0%, transparent 52%)",
                  }}
                />

                {/* Konten Overlay Glassmorphism bersih bergaya editorial yang meluncur sinkron */}
                <div className="relative z-10 flex h-full flex-col justify-between p-7 lg:p-9">
                  {/* Logo CatatResik terintegrasi langsung di dalam panel Double-Slider (ikut meluncur halus kiri ↔ kanan) */}
                  <div className="flex justify-center">
                    <BrandLockupPlaque
                      logoRef={desktopBrandAnchorRef}
                      logoSize={54}
                      contentReady={contentReady}
                      showRealLogo={showRealLogo}
                    />
                  </div>

                  {/* Kartu Glassmorphism Mengambang Utama */}
                  <div className="auth-glass-overlay-card my-auto rounded-[24px] px-7 py-8 text-center lg:px-8 lg:py-9">
                    <AnimatePresence mode="wait" initial={false}>
                      {!isRegister ? (
                        <motion.div
                          key="overlay-login-cta"
                          initial={{ opacity: 0, x: 18 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -18 }}
                          transition={{ duration: 0.34, ease: EASE_OUT_EXPO }}
                          className="space-y-4"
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
                              className="auth-glass-pill group inline-flex min-h-[48px] min-w-[200px] items-center justify-center gap-2 rounded-full px-7 text-sm font-semibold text-white"
                            >
                              <span>Daftar Baru</span>
                              <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" />
                            </button>
                          </div>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="overlay-register-cta"
                          initial={{ opacity: 0, x: -18 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: 18 }}
                          transition={{ duration: 0.34, ease: EASE_OUT_EXPO }}
                          className="space-y-4"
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
                              className="auth-glass-pill group inline-flex min-h-[48px] min-w-[200px] items-center justify-center gap-2 rounded-full px-7 text-sm font-semibold text-white"
                            >
                              <ArrowLeft className="h-4 w-4 transition-transform duration-200 group-hover:-translate-x-1" />
                              <span>Masuk Sekarang</span>
                            </button>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Catatan kaki tipis dan tenang */}
                  <p className="text-center text-[11px] font-medium tracking-[0.01em] text-white/75">
                    Dirancang untuk operasional meja kasir UMKM laundry harian.
                  </p>
                </div>
              </motion.aside>
            </div>
          </motion.section>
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
