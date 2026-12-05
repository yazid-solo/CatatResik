/**
 * Konfigurasi publik Frontend. Hanya variabel `NEXT_PUBLIC_*` yang aman di browser.
 * Rahasia server (GEMINI_API_KEY, service_role) TIDAK PERNAH dibaca di sini.
 */

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

// Akses literal agar Next.js meng-inline nilainya ke bundle browser.
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SUPABASE_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";
const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "";

export const publicEnv = {
  supabaseUrl: stripTrailingSlash(SUPABASE_URL),
  supabasePublishableKey: SUPABASE_PUBLISHABLE_KEY,
  apiBaseUrl: stripTrailingSlash(API_BASE_URL),
  appUrl: stripTrailingSlash(APP_URL),
} as const;

export function isSupabaseConfigured(): boolean {
  return Boolean(publicEnv.supabaseUrl && publicEnv.supabasePublishableKey);
}

export function isApiConfigured(): boolean {
  return Boolean(publicEnv.apiBaseUrl);
}

/** Origin aplikasi untuk redirect OAuth (prioritas env, fallback origin browser). */
export function resolveAppOrigin(): string {
  if (publicEnv.appUrl) return publicEnv.appUrl;
  if (typeof window !== "undefined") return window.location.origin;
  return "";
}
