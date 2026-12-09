"use client";

/**
 * Sumber tunggal HTTP client ke Backend FastAPI (`NEXT_PUBLIC_API_BASE_URL`).
 * Otomatis menyisipkan `Authorization: Bearer <access_token>`, menyegarkan sesi
 * saat 401, dan menerjemahkan error keamanan Backend (400/401/409/413/429) ke
 * pesan Bahasa Indonesia yang ramah.
 */

import { isApiConfigured, isSupabaseConfigured, resolveApiBaseUrl } from "./env";
import { isSafeSignedUrl, sanitizePromptHint } from "./security";
import { getSupabaseBrowserClient } from "./supabase/client";
import type {
  AIExtractResponse,
  AuthMeResponse,
  AuthSessionResponse,
  EmailLoginRequest,
  EmailRegisterRequest,
  EmailRegisterResponse,
  LaundryStatus,
  PaymentStatus,
  ProofKind,
  ReportPeriod,
  ReportSummary,
  ServicePrice,
  ServicePriceInput,
  ServicePriceUpdate,
  Shop,
  ShopSetupRequest,
  ShopSetupResponse,
  SignedUrlResponse,
  StorageUploadResponse,
  Transaction,
  TransactionContactUpdateRequest,
  TransactionCreateRequest,
  TransactionListResponse,
  TransactionPayRequest,
  TransactionStatusUpdateRequest,
  TransactionType,
} from "./types";

export class ApiError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number | null;
  readonly detail: string | null;

  constructor(
    message: string,
    status: number,
    options?: { retryAfterSeconds?: number | null; detail?: string | null },
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.retryAfterSeconds = options?.retryAfterSeconds ?? null;
    this.detail = options?.detail ?? null;
  }
}

export { isSafeSignedUrl };

function parseRetryAfter(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const parsed = Number.parseInt(headerValue, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

async function extractErrorDetail(response: Response): Promise<string | null> {
  try {
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) return null;
    const body = (await response.json()) as { detail?: unknown };
    if (typeof body.detail === "string" && body.detail.trim()) {
      return body.detail.trim();
    }
    if (Array.isArray(body.detail) && body.detail.length > 0) {
      const first = body.detail[0] as { msg?: unknown };
      if (typeof first?.msg === "string") {
        return first.msg.replace(/^Value error,\s*/i, "").trim();
      }
    }
    return null;
  } catch {
    return null;
  }
}

// Pola istilah teknis internal yang tidak boleh bocor langsung ke pesan pengguna.
const TECHNICAL_DETAIL_PATTERN =
  /\b(supabase|postgrest|postgres|postgresql|fastapi|uvicorn|pydantic|jwt|pkce|oauth|bearer|rls|sql|traceback|stack\s*trace|exception|schema|payload|endpoint|bucket|private\s*storage|signed\s*url|gemini|api[_ ]?key|env\.local|next_public_|allowed_origins|redirect_to|refresh[_ ]token|unit_price_idr|line_total_idr|min_price_idr|max_price_idr|price_idr|quick_prices|raw_ai_json|payment_method|mediarecorder|localhost|127\.0\.0\.1|429\/503|field\s+required|input\s+should\s+be|string\s+should\s+have|extra\s+inputs|value\s+is\s+not\s+a\s+valid|failed\s+to\s+fetch|networkerror)\b|\/api\/v1\//i;

function sanitizeUserFacingDetail(detail: string | null): string | null {
  if (!detail) return null;
  const cleaned = detail.trim();
  if (!cleaned) return null;
  if (TECHNICAL_DETAIL_PATTERN.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function buildFriendlyErrorMessage(
  status: number,
  detail: string | null,
  retryAfterSeconds: number | null,
): string {
  const safeDetail = sanitizeUserFacingDetail(detail);

  if (status === 401) {
    return safeDetail || "Sesi masuk Anda telah berakhir. Silakan masuk kembali.";
  }
  if (status === 409) {
    return safeDetail || "Data sudah tercatat sebelumnya (tagihan sudah lunas atau nama sudah digunakan).";
  }
  if (status === 413) {
    return safeDetail || "Ukuran foto atau rekaman terlalu besar (maksimal 4 MB). Coba ulangi dengan ukuran lebih kecil.";
  }
  if (status === 400 || status === 422) {
    return safeDetail || "Data yang dimasukkan belum sesuai. Mohon periksa kembali isian Anda.";
  }
  if (status === 429) {
    if (retryAfterSeconds) {
      return `Permintaan terlalu cepat. Mohon tunggu ${retryAfterSeconds} detik lalu coba lagi.`;
    }
    return safeDetail || "Permintaan terlalu cepat. Mohon tunggu sebentar lalu coba lagi.";
  }
  if (status === 404) {
    return safeDetail || "Data yang diminta tidak ditemukan.";
  }
  if (status === 504) {
    return safeDetail || "Proses membutuhkan waktu terlalu lama. Periksa koneksi internet Anda lalu coba lagi.";
  }
  if (status === 503) {
    return safeDetail || "Layanan sedang sibuk atau koneksi terganggu. Mohon coba beberapa saat lagi.";
  }
  if (status >= 500) {
    return safeDetail || "Terjadi gangguan sementara. Mohon coba beberapa saat lagi.";
  }
  return safeDetail || "Terjadi kendala saat memproses permintaan. Silakan coba lagi.";
}

async function getAccessToken(): Promise<string | null> {
  if (!isSupabaseConfigured()) return null;
  const supabase = getSupabaseBrowserClient();
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

let inflightRefresh: Promise<string | null> | null = null;

async function tryRefreshAccessToken(): Promise<string | null> {
  if (!isSupabaseConfigured()) return null;
  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = (async () => {
    try {
      const supabase = getSupabaseBrowserClient();
      const { data: refreshed, error } = await supabase.auth.refreshSession();
      if (!error && refreshed.session?.access_token) {
        return refreshed.session.access_token;
      }

      // Fallback lewat endpoint /api/v1/auth/refresh jika refresh_token tersimpan.
      const { data: current } = await supabase.auth.getSession();
      const refreshToken = current.session?.refresh_token;
      if (refreshToken && isApiConfigured()) {
        const refreshAbort = new AbortController();
        const refreshTimer = window.setTimeout(() => refreshAbort.abort(), 10_000);
        try {
          const res = await fetch(`${resolveApiBaseUrl()}/api/v1/auth/refresh`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ refresh_token: refreshToken }),
            signal: refreshAbort.signal,
          });
          if (res.ok) {
            const next = (await res.json()) as AuthSessionResponse;
            if (next.access_token && next.refresh_token) {
              await supabase.auth.setSession({
                access_token: next.access_token,
                refresh_token: next.refresh_token,
              });
              return next.access_token;
            }
          }
        } finally {
          window.clearTimeout(refreshTimer);
        }
      }
    } catch {
      // Abaikan error refresh; pemanggil akan mengarahkan ke /login.
    }
    return null;
  })();

  try {
    return await inflightRefresh;
  } finally {
    inflightRefresh = null;
  }
}

let inflightExpiredSession: Promise<void> | null = null;

async function handleExpiredSession(): Promise<void> {
  if (inflightExpiredSession) {
    return inflightExpiredSession;
  }
  inflightExpiredSession = (async () => {
    if (isSupabaseConfigured()) {
      try {
        await getSupabaseBrowserClient().auth.signOut();
      } catch {
        // Abaikan error signOut
      }
    }
    if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
      window.location.assign("/login?reason=session_expired");
    }
  })();

  try {
    await inflightExpiredSession;
  } finally {
    inflightExpiredSession = null;
  }
}

const DEFAULT_API_TIMEOUT_MS = 15_000;
const UPLOAD_API_TIMEOUT_MS = 30_000;
const EXTRACT_API_TIMEOUT_MS = 19_500;

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: BodyInit | null;
  json?: unknown;
  auth?: boolean;
  tokenOverride?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  accept?: string;
}

async function apiFetchResponse(path: string, options: RequestOptions = {}): Promise<Response> {
  if (!isApiConfigured()) {
    throw new ApiError(
      "Layanan CatatResik sedang belum tersedia saat ini. Silakan coba beberapa saat lagi.",
      503,
    );
  }

  const {
    method = "GET",
    body,
    json,
    auth = true,
    tokenOverride,
    signal,
    timeoutMs = DEFAULT_API_TIMEOUT_MS,
    accept = "application/json",
  } = options;
  const url = `${resolveApiBaseUrl()}${path}`;

  const execute = async (token: string | null): Promise<Response> => {
    const headers = new Headers({ Accept: accept });
    let requestBody: BodyInit | undefined;

    if (json !== undefined) {
      headers.set("Content-Type", "application/json");
      requestBody = JSON.stringify(json);
    } else if (body !== undefined && body !== null) {
      requestBody = body;
    }

    if (auth && token) {
      headers.set("Authorization", `Bearer ${token}`);
    }

    const controller = new AbortController();
    let timedOut = false;
    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        signal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }

    const timerId =
      timeoutMs > 0
        ? globalThis.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
        : null;

    try {
      return await fetch(url, {
        method,
        headers,
        body: requestBody,
        signal: controller.signal,
        cache: "no-store",
      });
    } catch (err) {
      if (timedOut) {
        throw new ApiError(
          "Koneksi membutuhkan waktu terlalu lama. Periksa internet Anda lalu coba muat ulang.",
          504,
        );
      }
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      throw new ApiError(
        "Tidak dapat terhubung ke CatatResik. Periksa koneksi internet Anda lalu coba lagi.",
        0,
      );
    } finally {
      if (timerId !== null) {
        globalThis.clearTimeout(timerId);
      }
      if (signal) {
        signal.removeEventListener("abort", onExternalAbort);
      }
    }
  };

  let token = auth ? (tokenOverride ?? (await getAccessToken())) : null;
  if (auth && !token) {
    token = await tryRefreshAccessToken();
    if (!token) {
      await handleExpiredSession();
      throw new ApiError("Sesi Anda telah berakhir. Silakan masuk kembali.", 401);
    }
  }

  let response = await execute(token);

  // Jika 401 pada permintaan terautentikasi, coba refresh token sekali lalu ulangi.
  if (response.status === 401 && auth && !tokenOverride) {
    const refreshedToken = await tryRefreshAccessToken();
    if (refreshedToken) {
      response = await execute(refreshedToken);
    }
    if (response.status === 401) {
      await handleExpiredSession();
    }
  }

  if (!response.ok) {
    const retryAfterSeconds = parseRetryAfter(response.headers.get("retry-after"));
    const detail = await extractErrorDetail(response);
    throw new ApiError(
      buildFriendlyErrorMessage(response.status, detail, retryAfterSeconds),
      response.status,
      { retryAfterSeconds, detail },
    );
  }

  return response;
}

async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await apiFetchResponse(path, options);
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

/** Sinkronkan token dari Backend `/auth/login` atau `/auth/register` ke cookie Supabase SSR. */
export async function syncSupabaseSession(
  accessToken: string,
  refreshToken: string,
): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const supabase = getSupabaseBrowserClient();
  const { error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
  if (error) {
    throw new ApiError("Gagal menyimpan sesi masuk Anda. Silakan coba masuk kembali.", 401);
  }
}

/* ------------------------------ Endpoint Auth ------------------------------ */

export function registerWithEmail(payload: EmailRegisterRequest): Promise<EmailRegisterResponse> {
  return apiRequest<EmailRegisterResponse>("/api/v1/auth/register", {
    method: "POST",
    json: payload,
    auth: false,
  });
}

export function loginWithEmail(payload: EmailLoginRequest): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>("/api/v1/auth/login", {
    method: "POST",
    json: payload,
    auth: false,
  });
}

export function getAuthMe(tokenOverride?: string): Promise<AuthMeResponse> {
  return apiRequest<AuthMeResponse>("/api/v1/auth/me", {
    method: "GET",
    auth: true,
    tokenOverride,
  });
}

/* ------------------------------ Endpoint Toko & Onboarding ------------------------------ */

export function setupShop(payload: ShopSetupRequest): Promise<ShopSetupResponse> {
  return apiRequest<ShopSetupResponse>("/api/v1/shops/setup", {
    method: "POST",
    json: payload,
  });
}

export function getMyShop(): Promise<Shop> {
  return apiRequest<Shop>("/api/v1/shops/me", { method: "GET" });
}

/* ------------------------------ Endpoint AI Multimodal ------------------------------ */

export function extractMedia(
  file: Blob,
  filename: string,
  hintText?: string,
  signal?: AbortSignal,
): Promise<AIExtractResponse> {
  const formData = new FormData();
  formData.append("file", file, filename);
  const safeHint = sanitizePromptHint(hintText, 300);
  if (safeHint) {
    formData.append("hint_text", safeHint);
  }
  return apiRequest<AIExtractResponse>("/api/v1/ai/extract", {
    method: "POST",
    body: formData,
    signal,
    timeoutMs: EXTRACT_API_TIMEOUT_MS,
  });
}

/* ------------------------------ Endpoint Transaksi & Bukti Foto ------------------------------ */

export interface ListTransactionsParams {
  payment_status?: PaymentStatus;
  laundry_status?: LaundryStatus;
  type?: TransactionType;
  stale_unpicked_days?: number;
  date_wib?: string;
  search?: string;
  has_proof?: boolean;
  limit?: number;
  offset?: number;
}

export function listTransactions(
  params: ListTransactionsParams = {},
  signal?: AbortSignal,
): Promise<TransactionListResponse> {
  const query = new URLSearchParams();
  if (params.payment_status) query.set("payment_status", params.payment_status);
  if (params.laundry_status) query.set("laundry_status", params.laundry_status);
  if (params.type) query.set("type", params.type);
  if (params.stale_unpicked_days !== undefined) {
    query.set("stale_unpicked_days", String(params.stale_unpicked_days));
  }
  if (params.date_wib) query.set("date_wib", params.date_wib);
  if (params.search?.trim()) query.set("search", params.search.trim());
  if (params.has_proof !== undefined) query.set("has_proof", String(params.has_proof));
  if (params.limit !== undefined) query.set("limit", String(params.limit));
  if (params.offset !== undefined) query.set("offset", String(params.offset));

  const qs = query.toString();
  return apiRequest<TransactionListResponse>(`/api/v1/transactions${qs ? `?${qs}` : ""}`, {
    method: "GET",
    signal,
  });
}

export function getTransaction(transactionId: string): Promise<Transaction> {
  return apiRequest<Transaction>(`/api/v1/transactions/${encodeURIComponent(transactionId)}`, {
    method: "GET",
  });
}

export function createTransaction(payload: TransactionCreateRequest): Promise<Transaction> {
  // Jaga ukuran raw_ai_json <= 32 KB agar selalu lolos batas Pydantic Backend.
  let safePayload = payload;
  if (payload.audit?.raw_ai_json) {
    const encodedSize = new TextEncoder().encode(JSON.stringify(payload.audit.raw_ai_json)).length;
    if (encodedSize > 30_000) {
      safePayload = {
        ...payload,
        audit: {
          ...payload.audit,
          raw_ai_json: {
            truncated: true,
            original_bytes: encodedSize,
            source_type: payload.source_type,
          },
        },
      };
    }
  }
  return apiRequest<Transaction>("/api/v1/transactions", {
    method: "POST",
    json: safePayload,
  });
}

export function payTransaction(
  transactionId: string,
  payload: TransactionPayRequest,
): Promise<Transaction> {
  return apiRequest<Transaction>(`/api/v1/transactions/${encodeURIComponent(transactionId)}/pay`, {
    method: "PATCH",
    json: payload,
  });
}

export function updateLaundryStatus(
  transactionId: string,
  payload: TransactionStatusUpdateRequest,
): Promise<Transaction> {
  return apiRequest<Transaction>(
    `/api/v1/transactions/${encodeURIComponent(transactionId)}/status`,
    {
      method: "PATCH",
      json: payload,
    },
  );
}

export function updateTransactionContact(
  transactionId: string,
  payload: TransactionContactUpdateRequest,
): Promise<Transaction> {
  return apiRequest<Transaction>(
    `/api/v1/transactions/${encodeURIComponent(transactionId)}/contact`,
    {
      method: "PATCH",
      json: payload,
    },
  );
}

export function uploadStandaloneProof(
  file: Blob,
  filename: string,
  kind: ProofKind,
): Promise<StorageUploadResponse> {
  const formData = new FormData();
  formData.append("file", file, filename);
  formData.append("kind", kind);
  return apiRequest<StorageUploadResponse>("/api/v1/transactions/proofs/upload", {
    method: "POST",
    body: formData,
    timeoutMs: UPLOAD_API_TIMEOUT_MS,
  });
}

export function uploadTransactionProof(
  transactionId: string,
  file: Blob,
  filename: string,
  kind: ProofKind,
): Promise<StorageUploadResponse> {
  const formData = new FormData();
  formData.append("file", file, filename);
  formData.append("kind", kind);
  return apiRequest<StorageUploadResponse>(
    `/api/v1/transactions/${encodeURIComponent(transactionId)}/proof`,
    {
      method: "POST",
      body: formData,
      timeoutMs: UPLOAD_API_TIMEOUT_MS,
    },
  );
}

export function getProofSignedUrl(
  transactionId: string,
  kind: ProofKind,
): Promise<SignedUrlResponse> {
  return apiRequest<SignedUrlResponse>(
    `/api/v1/transactions/${encodeURIComponent(transactionId)}/proof/${kind}/signed-url`,
    { method: "GET" },
  );
}

/* ------------------------------ Endpoint Daftar Harga ------------------------------ */

export function listPrices(includeInactive = false, signal?: AbortSignal): Promise<ServicePrice[]> {
  const qs = includeInactive ? "?include_inactive=true" : "";
  return apiRequest<ServicePrice[]>(`/api/v1/prices${qs}`, { method: "GET", signal });
}

export function createPrice(payload: ServicePriceInput): Promise<ServicePrice> {
  return apiRequest<ServicePrice>("/api/v1/prices", {
    method: "POST",
    json: payload,
  });
}

export function updatePrice(
  priceId: string,
  payload: ServicePriceUpdate,
): Promise<ServicePrice> {
  return apiRequest<ServicePrice>(`/api/v1/prices/${encodeURIComponent(priceId)}`, {
    method: "PUT",
    json: payload,
  });
}

export function deletePrice(priceId: string): Promise<void> {
  return apiRequest<void>(`/api/v1/prices/${encodeURIComponent(priceId)}`, {
    method: "DELETE",
  });
}

/* ------------------------------ Endpoint Laporan Tutup Kas ------------------------------ */

export function getReportSummary(
  period: ReportPeriod = "daily",
  signal?: AbortSignal,
  month?: string,
): Promise<ReportSummary> {
  const params = new URLSearchParams({ period });
  if (period === "monthly" && month) {
    params.set("month", month);
  }
  return apiRequest<ReportSummary>(`/api/v1/reports/summary?${params.toString()}`, {
    method: "GET",
    signal,
  });
}

function extractDownloadFilename(contentDisposition: string | null, fallback: string): string {
  if (!contentDisposition) return fallback;
  const match = /filename="?([a-zA-Z0-9._-]+\.xlsx)"?/i.exec(contentDisposition);
  return match?.[1] || fallback;
}

export async function downloadReportExcel(
  period: ReportPeriod = "daily",
  month?: string,
): Promise<{ blob: Blob; filename: string }> {
  const params = new URLSearchParams({ period });
  if (period === "monthly" && month) {
    params.set("month", month);
  }
  const response = await apiFetchResponse(`/api/v1/reports/export?${params.toString()}`, {
    method: "GET",
    timeoutMs: UPLOAD_API_TIMEOUT_MS,
    accept:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/json",
  });
  const blob = await response.blob();
  const fallback =
    period === "monthly" && month
      ? `CatatResik_Laporan_Bulanan_${month}.xlsx`
      : `CatatResik_Laporan_${period}.xlsx`;
  const filename = extractDownloadFilename(response.headers.get("content-disposition"), fallback);
  return { blob, filename };
}
