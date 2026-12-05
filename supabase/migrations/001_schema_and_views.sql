-- ============================================================================
-- CatatResik — Migration 001: Core Schema, Constraints, Indexes, and Cashflow View
-- Target       : Supabase PostgreSQL 17 (ap-southeast-1)
-- Branch/Scope : feat/database (supabase/migrations/001_schema_and_views.sql)
-- Author       : Tim TechVibe — Jogja AI Innovation Sprint 2026
--
-- Urutan eksekusi:
--   1. 001_schema_and_views.sql  (file ini)
--   2. 002_rls_and_storage.sql
--   3. 003_seed_wf_express.sql   (setelah akun Auth wfexpress@gmail.com dibuat)
--
-- Catatan:
--   - File ini dirancang idempotent (aman dijalankan ulang tanpa duplikasi).
--   - Berisi tepat 4 tabel inti di schema public + 1 view arus kas aman.
--   - Tidak ada UUID hardcode maupun data tiruan.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. Fungsi Trigger Helper untuk Pembaruan Otomatis kolom updated_at
--    SET search_path = '' wajib agar lolos Supabase Security Advisor
--    (mencegah peringatan "Function Search Path Mutable").
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.set_updated_at() IS
  'Trigger helper untuk mengisi updated_at = now() secara otomatis saat baris diperbarui.';

-- ----------------------------------------------------------------------------
-- 1. Tabel public.shops
--    Profil setiap UMKM laundry (multi-tenant: 1 akun Auth = tepat 1 toko).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shops (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  shop_name  text        NOT NULL DEFAULT 'Laundry Saya',
  wa_number  text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT shops_user_id_key       UNIQUE (user_id),
  CONSTRAINT shops_shop_name_check   CHECK (btrim(shop_name) <> '')
);

COMMENT ON TABLE public.shops IS
  'Profil toko UMKM laundry multi-tenant. Setiap akun auth.users hanya memiliki tepat satu toko.';

DROP TRIGGER IF EXISTS trg_shops_set_updated_at ON public.shops;
CREATE TRIGGER trg_shops_set_updated_at
  BEFORE UPDATE ON public.shops
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Tabel public.service_prices
--    Katalog layanan masing-masing toko.
--    Mendukung harga tetap (fixed), harga rentang (range + quick_prices 1-tap),
--    alias lokal/singkatan untuk AI (aliases), serta layanan draft (is_active=false).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_prices (
  id            uuid      PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id       uuid      NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  name          text      NOT NULL,
  category      text      NOT NULL,
  unit          text      NOT NULL,
  pricing_type  text      NOT NULL DEFAULT 'fixed',
  price_idr     integer,
  min_price_idr integer,
  max_price_idr integer,
  quick_prices  integer[] NOT NULL DEFAULT '{}',
  aliases       text[]    NOT NULL DEFAULT '{}',
  is_active     boolean   NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),

  -- Mencegah duplikasi nama layanan di dalam toko yang sama & mendukung seed UPSERT idempotent.
  CONSTRAINT service_prices_shop_name_key     UNIQUE (shop_id, name),
  CONSTRAINT service_prices_name_check        CHECK (btrim(name) <> ''),
  CONSTRAINT service_prices_category_check    CHECK (
    category IN ('kiloan', 'satuan', 'express', 'antar_jemput', 'lainnya')
  ),
  CONSTRAINT service_prices_unit_check        CHECK (
    unit IN ('kg', 'pcs', 'trip')
  ),
  CONSTRAINT service_prices_pricing_type_check CHECK (
    pricing_type IN ('fixed', 'range')
  ),
  CONSTRAINT service_prices_price_idr_check   CHECK (price_idr IS NULL OR price_idr >= 0),
  CONSTRAINT service_prices_min_price_check   CHECK (min_price_idr IS NULL OR min_price_idr >= 0),
  CONSTRAINT service_prices_max_price_check   CHECK (max_price_idr IS NULL OR max_price_idr >= 0),
  -- Rentang harga wajib lengkap (keduanya NULL untuk draft/fixed, atau keduanya terisi dengan max >= min).
  CONSTRAINT service_prices_range_bounds_check CHECK (
    (min_price_idr IS NULL AND max_price_idr IS NULL)
    OR (
      min_price_idr IS NOT NULL
      AND max_price_idr IS NOT NULL
      AND max_price_idr >= min_price_idr
    )
  ),
  -- Layanan aktif wajib memiliki nominal sesuai jenis harganya; layanan draft (is_active = false)
  -- seperti Antar-Jemput diizinkan tanpa harga asumsi terlebih dahulu.
  CONSTRAINT service_prices_active_pricing_check CHECK (
    (pricing_type = 'fixed' AND (NOT is_active OR price_idr IS NOT NULL))
    OR (pricing_type = 'range' AND (NOT is_active OR (min_price_idr IS NOT NULL AND max_price_idr IS NOT NULL)))
  )
);

COMMENT ON TABLE public.service_prices IS
  'Katalog tarif layanan tiap toko laundry (tetap & rentang), quick_prices untuk Kartu Konfirmasi 1-Tap, dan aliases untuk konteks AI.';

-- ----------------------------------------------------------------------------
-- 3. Tabel public.transactions
--    Buku kas utama pemasukan & pengeluaran laundry.
--    Aturan inti:
--      - receipt_code unik per toko (UNIQUE (shop_id, receipt_code)).
--      - receipt_image_path (nota awal/struk) terpisah dari payment_proof_path (bukti QRIS/transfer).
--      - PEMASUKAN wajib punya laundry_status; PENGELUARAN wajib laundry_status IS NULL.
--      - paid_at menjadi dasar arus kas; completed_at menjadi dasar deteksi cucian belum diambil >3 hari.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.transactions (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id            uuid        NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  receipt_code       text        NOT NULL,
  type               text        NOT NULL,
  customer_name      text,
  customer_wa        text,
  items_json         jsonb       NOT NULL DEFAULT '[]'::jsonb,
  total_idr          integer     NOT NULL,
  payment_status     text        NOT NULL,
  payment_method     text,
  laundry_status     text,
  source_type        text        NOT NULL,
  ai_transcript      text,
  notes              text,
  receipt_image_path text,
  payment_proof_path text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  completed_at       timestamptz,
  paid_at            timestamptz,

  CONSTRAINT transactions_shop_receipt_code_key  UNIQUE (shop_id, receipt_code),
  -- Composite unique key agar ai_audit_logs dapat menegakkan FK lintas-tenant (shop_id, transaction_id).
  CONSTRAINT transactions_shop_id_id_key         UNIQUE (shop_id, id),
  CONSTRAINT transactions_receipt_code_check     CHECK (btrim(receipt_code) <> ''),
  CONSTRAINT transactions_type_check             CHECK (type IN ('PEMASUKAN', 'PENGELUARAN')),
  CONSTRAINT transactions_items_json_check       CHECK (jsonb_typeof(items_json) = 'array'),
  CONSTRAINT transactions_total_idr_check        CHECK (total_idr >= 0),
  CONSTRAINT transactions_payment_status_check   CHECK (payment_status IN ('LUNAS', 'BELUM_BAYAR')),
  CONSTRAINT transactions_payment_method_check   CHECK (
    payment_method IS NULL OR payment_method IN ('TUNAI', 'QRIS', 'TRANSFER')
  ),
  CONSTRAINT transactions_laundry_status_check   CHECK (
    laundry_status IS NULL OR laundry_status IN ('DIPROSES', 'SELESAI', 'DIAMBIL')
  ),
  CONSTRAINT transactions_source_type_check      CHECK (
    source_type IN ('SUARA', 'FOTO_NOTA', 'FOTO_STRUK', 'BUKTI_QRIS', 'MANUAL')
  ),
  -- Pemasukan wajib memiliki status cucian; pengeluaran bukan cucian pelanggan sehingga wajib NULL.
  CONSTRAINT transactions_type_laundry_check     CHECK (
    (type = 'PEMASUKAN' AND laundry_status IS NOT NULL)
    OR (type = 'PENGELUARAN' AND laundry_status IS NULL)
  ),
  -- Pemasukan yang sudah LUNAS wajib mencatat metode bayar agar rekonsiliasi Tunai vs Non-Tunai akurat.
  -- Tidak menghambat transaksi BELUM_BAYAR (payment_method boleh NULL) maupun PENGELUARAN.
  CONSTRAINT transactions_paid_income_method_check CHECK (
    NOT (type = 'PEMASUKAN' AND payment_status = 'LUNAS' AND payment_method IS NULL)
  )
);

COMMENT ON TABLE public.transactions IS
  'Tabel transaksi pemasukan order laundry dan pengeluaran operasional per toko dengan pemisahan status bayar, status cucian, dan path bukti foto.';

DROP TRIGGER IF EXISTS trg_transactions_set_updated_at ON public.transactions;
CREATE TRIGGER trg_transactions_set_updated_at
  BEFORE UPDATE ON public.transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Tabel public.ai_audit_logs
--    Catatan hasil ekstraksi AI untuk audit akurasi, koreksi pengguna (was_edited),
--    dan pemantauan latensi.
--
--    Keamanan lintas-tenant di level skema:
--    Composite FK (shop_id, transaction_id) -> public.transactions(shop_id, id)
--    dengan ON DELETE SET NULL (transaction_id) (fitur PostgreSQL 15+/17) memastikan:
--      1. Jika transaction_id NULL -> valid (log sebelum transaksi disimpan / dibatalkan).
--      2. Jika transaction_id tidak NULL -> WAJIB merujuk transaksi pada shop_id yang sama.
--      3. Jika transaksi dihapus -> hanya transaction_id yang menjadi NULL, shop_id tetap utuh.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_audit_logs (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id        uuid        NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  transaction_id uuid,
  source_type    text        NOT NULL,
  raw_ai_json    jsonb       NOT NULL,
  was_edited     boolean     NOT NULL DEFAULT false,
  latency_ms     integer,
  created_at     timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT ai_audit_logs_source_type_check      CHECK (btrim(source_type) <> ''),
  CONSTRAINT ai_audit_logs_latency_ms_check       CHECK (latency_ms IS NULL OR latency_ms >= 0),
  CONSTRAINT ai_audit_logs_shop_transaction_fkey
    FOREIGN KEY (shop_id, transaction_id)
    REFERENCES public.transactions (shop_id, id)
    ON DELETE SET NULL (transaction_id)
);

COMMENT ON TABLE public.ai_audit_logs IS
  'Log audit ekstraksi AI multimodal per toko; menegakkan relasi transaction_id dalam shop_id yang sama.';

-- ----------------------------------------------------------------------------
-- 5. Indeks Performa
--    6 indeks operasional utama sesuai BLUEPRINT.md + 2 indeks pendukung FK audit log.
-- ----------------------------------------------------------------------------

-- Katalog harga aktif toko (dimuat saat AI extract & halaman daftar harga)
CREATE INDEX IF NOT EXISTS idx_prices_shop_active
  ON public.service_prices (shop_id, is_active);

-- Riwayat transaksi terbaru toko (Tab 1 Catat)
CREATE INDEX IF NOT EXISTS idx_tx_shop_created
  ON public.transactions (shop_id, created_at DESC);

-- Partial index tagihan BELUM_BAYAR (Tab 2 Tunggakan, Total Piutang, & Smart QRIS Auto-Matcher)
CREATE INDEX IF NOT EXISTS idx_tx_shop_unpaid
  ON public.transactions (shop_id, payment_status)
  WHERE payment_status = 'BELUM_BAYAR';

-- Partial index cucian SELESAI yang belum diambil (>3 hari sejak completed_at)
CREATE INDEX IF NOT EXISTS idx_tx_shop_unpicked
  ON public.transactions (shop_id, COALESCE(completed_at, created_at))
  WHERE laundry_status = 'SELESAI';

-- Partial index transaksi LUNAS berbasis tanggal pembayaran (Tutup Kas harian/mingguan)
CREATE INDEX IF NOT EXISTS idx_tx_shop_paid
  ON public.transactions (shop_id, paid_at DESC)
  WHERE payment_status = 'LUNAS';

-- Partial index auto-lookup nomor WhatsApp pelanggan langganan berdasarkan nama
CREATE INDEX IF NOT EXISTS idx_tx_shop_cust_wa
  ON public.transactions (shop_id, lower(customer_name), created_at DESC)
  WHERE customer_wa IS NOT NULL;

-- Indeks pendukung foreign key & query riwayat audit log (mencegah warning unindexed_foreign_keys)
CREATE INDEX IF NOT EXISTS idx_audit_shop_created
  ON public.ai_audit_logs (shop_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_shop_tx
  ON public.ai_audit_logs (shop_id, transaction_id);

-- ----------------------------------------------------------------------------
-- 6. View public.v_daily_cashflow
--    Rekap arus kas harian berbasis kas (cash basis) dalam zona waktu WIB (Asia/Jakarta).
--    WAJIB WITH (security_invoker = true) agar seluruh query pada view tetap
--    menjalankan RLS milik pengguna yang login (tidak pernah bypass RLS).
--
--    Catatan kolom tanggal:
--      Menyediakan `cash_date` dan `tanggal_wib` (nilai identik) agar kompatibel
--      dengan kontrak spesifikasi sekaligus referensi BLUEPRINT.md.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_daily_cashflow
WITH (security_invoker = true) AS
SELECT
  shop_id,
  (COALESCE(paid_at, created_at) AT TIME ZONE 'Asia/Jakarta')::date AS cash_date,
  (COALESCE(paid_at, created_at) AT TIME ZONE 'Asia/Jakarta')::date AS tanggal_wib,

  -- Pemasukan LUNAS tunai (masuk ke laci kasir)
  COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PEMASUKAN'
      AND payment_status = 'LUNAS'
      AND payment_method = 'TUNAI'
  ), 0) AS masuk_tunai,

  -- Pemasukan LUNAS non-tunai (QRIS & Transfer)
  COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PEMASUKAN'
      AND payment_status = 'LUNAS'
      AND payment_method IN ('QRIS', 'TRANSFER')
  ), 0) AS masuk_non_tunai,

  -- Pengeluaran LUNAS tunai (mengurangi uang laci; NULL diperlakukan sebagai TUNAI)
  COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PENGELUARAN'
      AND payment_status = 'LUNAS'
      AND COALESCE(payment_method, 'TUNAI') = 'TUNAI'
  ), 0) AS keluar_tunai,

  -- Pengeluaran LUNAS non-tunai (QRIS & Transfer; tidak mengurangi uang laci)
  COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PENGELUARAN'
      AND payment_status = 'LUNAS'
      AND payment_method IN ('QRIS', 'TRANSFER')
  ), 0) AS keluar_non_tunai,

  -- Total seluruh pengeluaran yang sudah dibayar
  COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PENGELUARAN'
      AND payment_status = 'LUNAS'
  ), 0) AS total_pengeluaran,

  -- Saldo Laci Tunai = Masuk Tunai - Keluar Tunai
  COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PEMASUKAN'
      AND payment_status = 'LUNAS'
      AND payment_method = 'TUNAI'
  ), 0) - COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PENGELUARAN'
      AND payment_status = 'LUNAS'
      AND COALESCE(payment_method, 'TUNAI') = 'TUNAI'
  ), 0) AS saldo_laci_tunai,

  -- Laba Bersih Kas = Total Pemasukan LUNAS - Total Pengeluaran LUNAS
  COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PEMASUKAN'
      AND payment_status = 'LUNAS'
  ), 0) - COALESCE(SUM(total_idr) FILTER (
    WHERE type = 'PENGELUARAN'
      AND payment_status = 'LUNAS'
  ), 0) AS laba_bersih_kas

FROM public.transactions
WHERE payment_status = 'LUNAS'
GROUP BY
  shop_id,
  (COALESCE(paid_at, created_at) AT TIME ZONE 'Asia/Jakarta')::date;

COMMENT ON VIEW public.v_daily_cashflow IS
  'Ringkasan arus kas harian (Asia/Jakarta) berbasis paid_at dengan security_invoker = true. Transaksi BELUM_BAYAR tidak dihitung sebagai arus kas masuk/keluar.';

COMMIT;
