/**
 * Konfigurasi publik Frontend. Hanya variabel `NEXT_PUBLIC_*` yang aman di browser.
 * Rahasia server (GEMINI_API_KEY, service_role) TIDAK PERNAH dibaca di sini.
 */

function cleanEnvValue(value: string): string {
  let cleaned = value.trim();
  if (
    cleaned.length >= 2 &&
    cleaned[0] === cleaned[cleaned.length - 1] &&
    (cleaned[0] === '"' || cleaned[0] === "'")
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

function stripTrailingSlash(value: string): string {
  return cleanEnvValue(value).replace(/\/+$/, "");
}

function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "[::1]";
}

function isLoopbackUrl(url: string): boolean {
  if (!url) return false;
  try {
    return isLoopbackHostname(new URL(url).hostname);
  } catch {
    return false;
  }
}

// Akses literal agar Next.js meng-inline nilainya ke bundle browser.
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SUPABASE_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";
const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "";

export const publicEnv = {
  supabaseUrl: stripTrailingSlash(SUPABASE_URL),
  supabasePublishableKey: cleanEnvValue(SUPABASE_PUBLISHABLE_KEY),
  apiBaseUrl: stripTrailingSlash(API_BASE_URL),
  appUrl: stripTrailingSlash(APP_URL),
} as const;

export function isSupabaseConfigured(): boolean {
  return Boolean(publicEnv.supabaseUrl && publicEnv.supabasePublishableKey);
}

export function isApiConfigured(): boolean {
  return Boolean(publicEnv.apiBaseUrl);
}

/**
 * Base URL API Backend untuk pemanggilan dari browser maupun server.
 * Jika Frontend lokal dibuka dari perangkat lain di Wi-Fi yang sama (`http://192.168.x.x:3000`)
 * sementara `NEXT_PUBLIC_API_BASE_URL` masih mengarah ke `localhost`, gunakan path same-origin
 * (`""`) agar Next.js dev rewrite meneruskannya ke Backend lokal tanpa error CORS/localhost.
 */
export function resolveApiBaseUrl(): string {
  if (
    typeof window !== "undefined" &&
    isLoopbackUrl(publicEnv.apiBaseUrl) &&
    !isLoopbackHostname(window.location.hostname)
  ) {
    return "";
  }
  return publicEnv.apiBaseUrl;
}

/** Origin aplikasi untuk redirect OAuth (prioritas env, otomatis ikut origin browser saat diakses via LAN). */
export function resolveAppOrigin(): string {
  if (
    typeof window !== "undefined" &&
    isLoopbackUrl(publicEnv.appUrl) &&
    !isLoopbackHostname(window.location.hostname)
  ) {
    return window.location.origin;
  }
  if (publicEnv.appUrl) return publicEnv.appUrl;
  if (typeof window !== "undefined") return window.location.origin;
  return "";
}

/**
 * Resolusi origin request server/proxy Next.js yang aman untuk `NextResponse.redirect()`.
 * Mencegah bug `next dev -H 0.0.0.0` di mana `request.nextUrl.origin` menjadi `http://0.0.0.0:3000`
 * (yang ditolak browser Windows dengan `ERR_ADDRESS_INVALID`) dengan membaca `x-forwarded-host`/`host`.
 */
export function resolveRequestOrigin(request: { headers: Headers; nextUrl: URL }): string {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const hostHeader = forwardedHost || request.headers.get("host")?.trim();

  if (process.env.NODE_ENV === "production") {
    const allowedHosts = new Set<string>();
    const addHost = (raw?: string | null) => {
      if (!raw) return;
      const trimmed = raw.trim();
      if (!trimmed) return;
      try {
        const parsed = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
        allowedHosts.add(parsed.host.toLowerCase());
      } catch {
        // Abaikan konfigurasi host yang tidak valid
      }
    };
    addHost(publicEnv.appUrl);
    addHost(request.nextUrl.host);
    addHost(process.env.VERCEL_URL);
    addHost(process.env.VERCEL_PROJECT_PRODUCTION_URL);

    if (hostHeader && allowedHosts.has(hostHeader.toLowerCase())) {
      const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
      const proto =
        forwardedProto === "https" || forwardedProto === "http"
          ? `${forwardedProto}:`
          : request.nextUrl.protocol;
      return `${proto}//${hostHeader}`;
    }
    if (publicEnv.appUrl) return publicEnv.appUrl;
    return request.nextUrl.origin;
  }

  if (
    hostHeader &&
    !hostHeader.startsWith("0.0.0.0") &&
    !hostHeader.startsWith("[::]") &&
    /^[a-zA-Z0-9._:\-[\]]+$/.test(hostHeader)
  ) {
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const proto =
      forwardedProto === "https" || forwardedProto === "http"
        ? `${forwardedProto}:`
        : request.nextUrl.protocol;
    return `${proto}//${hostHeader}`;
  }

  if (request.nextUrl.hostname === "0.0.0.0" || request.nextUrl.hostname === "::") {
    const port = request.nextUrl.port ? `:${request.nextUrl.port}` : "";
    return `${request.nextUrl.protocol}//localhost${port}`;
  }

  return request.nextUrl.origin;
}
