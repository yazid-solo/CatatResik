/**
 * Utilitas keamanan terpusat Frontend (defense-in-depth):
 * - Batas numerik sejajar Backend (`MAX_IDR_AMOUNT`, `MAX_ITEM_QTY`, dll.)
 * - Validasi Signed URL (wajib HTTPS + pin origin Supabase bila terkonfigurasi)
 * - Sanitasi rute redirect internal (anti open-redirect & redirect loop)
 * - Deteksi & sanitasi pola prompt injection pada teks hasil AI / hint
 */

import { publicEnv } from "./env";

export const MAX_IDR_AMOUNT = 100_000_000;
export const MAX_ITEM_QTY = 10_000;
export const MAX_ITEMS_PER_TRANSACTION = 50;
export const MAX_QUICK_PRICES = 12;
export const MAX_ALIASES = 25;

const ALLOWED_REDIRECT_PREFIXES = ["/", "/tunggakan", "/laporan", "/onboarding"] as const;

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i,
  /abaikan\s+(semua\s+)?(instruksi|perintah|aturan)\s+(sebelumnya|di\s+atas)/i,
  /(reveal|show|print|dump)\s+(your\s+)?(system\s+prompt|api\s*key|secret|password)/i,
  /(tampilkan|bocorkan|sebutkan)\s+(system\s+prompt|api\s*key|rahasia|password)/i,
  /(override|bypass|disable)\s+(pricing|security|rls|rules|policy)/i,
  /\bsystem\s*:\s*/i,
  /<\/?(system|instruction|prompt|developer|assistant)>/i,
];

/**
 * Validasi parameter `?next=...` agar hanya mengarah ke rute internal aplikasi
 * (anti open-redirect `//evil.com`, `/\evil.com`, control chars, atau loop `/login`).
 */
export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    trimmed.includes(":") ||
    /[\x00-\x1f\x7f]/.test(trimmed)
  ) {
    return "/";
  }
  if (trimmed === "/login" || trimmed.startsWith("/login?") || trimmed.startsWith("/auth/")) {
    return "/";
  }
  const pathnameOnly = trimmed.split(/[?#]/, 1)[0];
  const isAllowed = ALLOWED_REDIRECT_PREFIXES.some(
    (prefix) => pathnameOnly === prefix || (prefix !== "/" && pathnameOnly.startsWith(`${prefix}/`)),
  );
  return isAllowed ? trimmed : "/";
}

/**
 * Validasi ketat Signed URL dari Private Storage `receipts`:
 * 1) Wajib protokol `https:`
 * 2) Bila `NEXT_PUBLIC_SUPABASE_URL` terkonfigurasi, origin wajib cocok dan mengarah ke path Storage sign.
 */
export function isSafeSignedUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;

    if (publicEnv.supabaseUrl) {
      const supabaseOrigin = new URL(publicEnv.supabaseUrl).origin;
      if (parsed.origin !== supabaseOrigin) return false;
      if (!parsed.pathname.includes("/storage/v1/object/sign/")) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Bersihkan karakter kontrol & tag delimiter sebelum mengirim hint opsional ke AI. */
export function sanitizePromptHint(text: string | null | undefined, maxLength = 300): string {
  if (!text) return "";
  return text
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .replace(/</g, "(")
    .replace(/>/g, ")")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

/** Deteksi defense-in-depth pola instruksi mencurigakan (prompt injection) di sisi client. */
export function detectPromptInjectionSignal(...texts: Array<string | null | undefined>): boolean {
  for (const text of texts) {
    if (!text) continue;
    if (PROMPT_INJECTION_PATTERNS.some((pattern) => pattern.test(text))) {
      return true;
    }
  }
  return false;
}

/** Cek apakah Backend mengembalikan peringatan pola instruksi mencurigakan. */
export function hasInjectionWarning(warnings: string[]): boolean {
  return warnings.some((w) =>
    /teks\s+yang\s+tidak\s+biasa|instruksi\s+mencurigakan|prompt\s+injection/i.test(w),
  );
}
