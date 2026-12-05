/**
 * Tipe kontrak API — cermin 1:1 dari skema Pydantic v2 Backend
 * (`backend/app/schemas/shop.py`, `transactions.py`, `ai.py`).
 * Satu-satunya sumber tipe data API di Frontend.
 */

export type TransactionType = "PEMASUKAN" | "PENGELUARAN";
export type PaymentStatus = "LUNAS" | "BELUM_BAYAR";
export type PaymentMethod = "TUNAI" | "QRIS" | "TRANSFER";
export type LaundryStatus = "DIPROSES" | "SELESAI" | "DIAMBIL";
export type SourceType = "SUARA" | "FOTO_NOTA" | "FOTO_STRUK" | "BUKTI_QRIS" | "MANUAL";
export type ProofKind = "receipt" | "payment";
export type AIDocType = "ORDER_LAUNDRY" | "PENGELUARAN" | "BUKTI_BAYAR";

export type ServiceCategory = "kiloan" | "satuan" | "express" | "antar_jemput" | "lainnya";
export type ServiceUnit = "kg" | "pcs" | "trip";
export type PricingType = "fixed" | "range";
export type ReportPeriod = "daily" | "weekly" | "monthly" | "all";

/* ------------------------------ Auth & Shop ------------------------------ */

export interface Shop {
  id: string;
  user_id: string;
  shop_name: string;
  wa_number: string | null;
  created_at: string;
  updated_at: string | null;
}

export interface AuthSessionResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number | null;
  expires_at: number | null;
  user_id: string;
  email: string;
  shop: Shop | null;
  needs_onboarding: boolean;
}

export interface EmailRegisterRequest {
  shop_name: string;
  email: string;
  password: string;
  wa_number?: string | null;
}

export interface EmailRegisterResponse {
  user_id: string;
  email: string;
  email_confirmation_required: boolean;
  needs_onboarding: boolean;
  access_token: string | null;
  refresh_token: string | null;
  token_type: string;
  expires_in: number | null;
  expires_at: number | null;
  shop: Shop | null;
  preset_prices_seeded: number;
  message: string;
}

export interface EmailLoginRequest {
  email: string;
  password: string;
}

export interface AuthMeResponse {
  user_id: string;
  email: string | null;
  shop: Shop | null;
  needs_onboarding: boolean;
}

export interface ShopSetupRequest {
  shop_name: string;
  wa_number?: string | null;
}

export interface ShopSetupResponse {
  shop: Shop;
  created: boolean;
  preset_prices_seeded: number;
}

/* ------------------------------ Service Prices ------------------------------ */

export interface ServicePriceInput {
  name: string;
  category: ServiceCategory;
  unit: ServiceUnit;
  pricing_type: PricingType;
  price_idr: number | null;
  min_price_idr: number | null;
  max_price_idr: number | null;
  quick_prices: number[];
  aliases: string[];
  is_active: boolean;
}

export interface ServicePrice extends ServicePriceInput {
  id: string;
  shop_id: string;
  created_at: string;
}

export type ServicePriceUpdate = Partial<ServicePriceInput>;

/* ------------------------------ Transactions ------------------------------ */

export interface TransactionLineItem {
  service_id: string | null;
  name: string;
  qty: number;
  unit: string;
  unit_price_idr: number | null;
  line_total_idr: number | null;
  subtotal_idr: number;
  is_custom: boolean;
}

export interface AIAuditPayload {
  source_type: SourceType | null;
  raw_ai_json: Record<string, unknown>;
  was_edited: boolean;
  latency_ms: number | null;
}

export interface TransactionCreateRequest {
  type: TransactionType;
  customer_name: string | null;
  customer_wa: string | null;
  items: TransactionLineItem[];
  payment_status: PaymentStatus;
  payment_method: PaymentMethod | null;
  laundry_status: LaundryStatus | null;
  source_type: SourceType;
  ai_transcript: string | null;
  notes: string | null;
  receipt_image_path: string | null;
  payment_proof_path: string | null;
  audit: AIAuditPayload | null;
}

export interface TransactionPayRequest {
  payment_method: PaymentMethod;
  payment_proof_path?: string | null;
  notes?: string | null;
}

export interface TransactionStatusUpdateRequest {
  laundry_status: LaundryStatus;
}

export interface TransactionContactUpdateRequest {
  customer_wa: string | null;
}

/** Bentuk baris `items_json` yang disimpan Backend setelah dihitung ulang. */
export interface StoredLineItem {
  service_id?: string | null;
  name?: string;
  qty?: number;
  unit?: string;
  unit_price_idr?: number | null;
  line_total_idr?: number | null;
  subtotal_idr?: number;
  is_custom?: boolean;
}

export interface Transaction {
  id: string;
  shop_id: string;
  receipt_code: string;
  type: TransactionType;
  customer_name: string | null;
  customer_wa: string | null;
  items_json: StoredLineItem[];
  total_idr: number;
  payment_status: PaymentStatus;
  payment_method: PaymentMethod | null;
  laundry_status: LaundryStatus | null;
  source_type: SourceType;
  ai_transcript: string | null;
  notes: string | null;
  receipt_image_path: string | null;
  payment_proof_path: string | null;
  created_at: string;
  updated_at: string | null;
  completed_at: string | null;
  paid_at: string | null;
  days_since_completed: number | null;
  is_stale_unpicked: boolean;
}

export interface TransactionListResponse {
  items: Transaction[];
  count: number;
}

export interface StorageUploadResponse {
  path: string;
  kind: ProofKind;
  signed_url: string;
  expires_in: number;
}

export interface SignedUrlResponse {
  path: string;
  signed_url: string;
  expires_in: number;
}

/* ------------------------------ AI Extraction ------------------------------ */

export interface PricedOrderItem {
  matched_service_id: string | null;
  service_name: string;
  raw_label: string;
  category: string | null;
  qty: number;
  unit: string;
  pricing_type: "fixed" | "range" | "custom";
  unit_price_idr: number | null;
  subtotal_idr: number | null;
  needs_price_pick: boolean;
  min_price_idr: number | null;
  max_price_idr: number | null;
  quick_prices: number[];
  is_custom: boolean;
  price_warning: string | null;
}

export interface PricedExpenseItem {
  name: string;
  qty: number;
  unit: string;
  line_total_idr: number;
  subtotal_idr: number;
}

export interface TotalDiscrepancy {
  written_total_idr: number;
  calculated_total_idr: number;
  difference_idr: number;
  message: string;
}

export interface PricingResult {
  transaction_type: TransactionType;
  items: PricedOrderItem[];
  expense_items: PricedExpenseItem[];
  calculated_total_idr: number;
  has_unpriced_items: boolean;
  written_total_idr: number | null;
  discrepancy: TotalDiscrepancy | null;
  payment_status: PaymentStatus;
  payment_method: PaymentMethod | null;
  warnings: string[];
}

export interface QrisMatchCandidate {
  transaction_id: string;
  receipt_code: string;
  customer_name: string | null;
  customer_wa: string | null;
  total_idr: number;
  created_at: string | null;
  score: number;
  amount_exact: boolean;
  name_similarity: number;
  reason: string;
}

export interface QrisMatchResult {
  is_payment_proof: boolean;
  detected_amount_idr: number | null;
  sender_name: string | null;
  payment_method: PaymentMethod | null;
  best_match: QrisMatchCandidate | null;
  candidates: QrisMatchCandidate[];
}

export interface AIExtractResponse {
  doc_type: AIDocType;
  source_type: SourceType;
  transcript_or_summary: string;
  customer_name: string | null;
  customer_wa: string | null;
  customer_wa_source: "extracted" | "history_lookup" | "none";
  pricing: PricingResult;
  qris_match: QrisMatchResult | null;
  warnings: string[];
  model_used: string;
  latency_ms: number;
  raw_ai_json: Record<string, unknown>;
}

/* ------------------------------ Reports ------------------------------ */

export interface DailyCashflowPoint {
  cash_date: string;
  tanggal_wib: string;
  masuk_tunai: number;
  masuk_non_tunai: number;
  keluar_tunai: number;
  keluar_non_tunai: number;
  total_pengeluaran: number;
  saldo_laci_tunai: number;
  laba_bersih_kas: number;
}

export interface ReportSummary {
  period: ReportPeriod;
  start_date: string;
  end_date: string;
  timezone: string;
  masuk_tunai: number;
  masuk_non_tunai: number;
  total_pemasukan_lunas: number;
  keluar_tunai: number;
  keluar_non_tunai: number;
  total_pengeluaran: number;
  saldo_laci_tunai: number;
  laba_bersih_kas: number;
  total_piutang_aktif: number;
  unpaid_count: number;
  daily_breakdown: DailyCashflowPoint[];
}
