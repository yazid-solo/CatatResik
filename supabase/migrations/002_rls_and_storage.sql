-- ============================================================================
-- CatatResik — Migration 002: Privileges, Row Level Security (RLS), and Storage
-- Target       : Supabase PostgreSQL 17 (ap-southeast-1)
-- Branch/Scope : feat/database (supabase/migrations/002_rls_and_storage.sql)
-- Author       : Tim TechVibe — Jogja AI Innovation Sprint 2026
--
-- Prasyarat:
--   - 001_schema_and_views.sql sudah dijalankan terlebih dahulu.
--
-- Prinsip Keamanan yang Ditegakkan:
--   1. Least privilege: cabut semua hak akses dari PUBLIC dan anon.
--   2. RLS aktif di seluruh 4 tabel inti (multi-tenant per pemilik toko).
--   3. Seluruh policy menggunakan TO authenticated dan (SELECT auth.uid()).
--      Tidak menggunakan auth.role() (deprecated) maupun user_metadata.
--   4. Seluruh policy UPDATE memiliki USING dan WITH CHECK (anti IDOR / anti pindah shop_id).
--   5. ai_audit_logs memvalidasi transaction_id berasal dari shop_id yang sama.
--   6. Private Storage bucket `receipts` (public = false, maks 4 MB, MIME gambar)
--      dengan validasi path ketat tepat 1 level folder: {shop_id}/{filename}.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Least Privilege Database Roles
--    Cabut akses bebas dari PUBLIC dan anon, lalu berikan hanya hak minimum
--    kepada role `authenticated` (semua akses tetap disaring oleh RLS).
-- ----------------------------------------------------------------------------
REVOKE ALL ON TABLE
  public.shops,
  public.service_prices,
  public.transactions,
  public.ai_audit_logs
FROM PUBLIC, anon;

REVOKE ALL ON public.v_daily_cashflow FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon;

-- shops: pengguna hanya membaca, membuat (maks 1), dan memperbarui tokonya sendiri.
-- Penghapusan toko mengikuti penghapusan akun auth.users (ON DELETE CASCADE).
GRANT SELECT, INSERT, UPDATE ON TABLE public.shops TO authenticated;

-- service_prices, transactions, ai_audit_logs: CRUD terisolasi per shop_id lewat RLS.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.service_prices,
  public.transactions,
  public.ai_audit_logs
TO authenticated;

-- View arus kas hanya untuk SELECT (menjalankan RLS lewat security_invoker = true).
GRANT SELECT ON public.v_daily_cashflow TO authenticated;

-- Izinkan trigger set_updated_at() dieksekusi saat authenticated melakukan UPDATE.
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Aktifkan Row Level Security (RLS) pada Keempat Tabel Inti
-- ----------------------------------------------------------------------------
ALTER TABLE public.shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_audit_logs ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 3. RLS Policies — public.shops
--    Satu pengguna hanya boleh melihat, membuat (1 toko berkat UNIQUE user_id),
--    dan mengubah profil tokonya sendiri. Tidak dapat mengambil alih toko lain.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "shops_select_own" ON public.shops;
CREATE POLICY "shops_select_own"
  ON public.shops
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "shops_insert_own" ON public.shops;
CREATE POLICY "shops_insert_own"
  ON public.shops
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "shops_update_own" ON public.shops;
CREATE POLICY "shops_update_own"
  ON public.shops
  FOR UPDATE
  TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

-- ----------------------------------------------------------------------------
-- 4. RLS Policies — public.service_prices
--    CRUD katalog harga hanya untuk toko milik pengguna yang sedang login.
--    USING + WITH CHECK pada UPDATE mencegah perpindahan shop_id ke toko lain.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "service_prices_select_own" ON public.service_prices;
CREATE POLICY "service_prices_select_own"
  ON public.service_prices
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = service_prices.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "service_prices_insert_own" ON public.service_prices;
CREATE POLICY "service_prices_insert_own"
  ON public.service_prices
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = service_prices.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "service_prices_update_own" ON public.service_prices;
CREATE POLICY "service_prices_update_own"
  ON public.service_prices
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = service_prices.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = service_prices.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "service_prices_delete_own" ON public.service_prices;
CREATE POLICY "service_prices_delete_own"
  ON public.service_prices
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = service_prices.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- 5. RLS Policies — public.transactions
--    Seluruh operasi baca, catat, pelunasan, ubah status cucian, dan hapus
--    hanya diizinkan pada transaksi milik toko pengguna yang terautentikasi.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "transactions_select_own" ON public.transactions;
CREATE POLICY "transactions_select_own"
  ON public.transactions
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = transactions.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "transactions_insert_own" ON public.transactions;
CREATE POLICY "transactions_insert_own"
  ON public.transactions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = transactions.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "transactions_update_own" ON public.transactions;
CREATE POLICY "transactions_update_own"
  ON public.transactions
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = transactions.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = transactions.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "transactions_delete_own" ON public.transactions;
CREATE POLICY "transactions_delete_own"
  ON public.transactions
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = transactions.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- 6. RLS Policies — public.ai_audit_logs
--    Selain memverifikasi kepemilikan shop_id, policy INSERT dan UPDATE juga
--    memastikan bahwa jika transaction_id tidak NULL, transaksi tersebut WAJIB
--    berada pada shop_id yang sama (lapisan pengaman ganda bersama composite FK).
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "ai_audit_logs_select_own" ON public.ai_audit_logs;
CREATE POLICY "ai_audit_logs_select_own"
  ON public.ai_audit_logs
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = ai_audit_logs.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "ai_audit_logs_insert_own" ON public.ai_audit_logs;
CREATE POLICY "ai_audit_logs_insert_own"
  ON public.ai_audit_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = ai_audit_logs.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
    AND (
      ai_audit_logs.transaction_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.transactions t
        WHERE t.id = ai_audit_logs.transaction_id
          AND t.shop_id = ai_audit_logs.shop_id
      )
    )
  );

DROP POLICY IF EXISTS "ai_audit_logs_update_own" ON public.ai_audit_logs;
CREATE POLICY "ai_audit_logs_update_own"
  ON public.ai_audit_logs
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = ai_audit_logs.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = ai_audit_logs.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
    AND (
      ai_audit_logs.transaction_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.transactions t
        WHERE t.id = ai_audit_logs.transaction_id
          AND t.shop_id = ai_audit_logs.shop_id
      )
    )
  );

DROP POLICY IF EXISTS "ai_audit_logs_delete_own" ON public.ai_audit_logs;
CREATE POLICY "ai_audit_logs_delete_own"
  ON public.ai_audit_logs
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id = ai_audit_logs.shop_id
        AND s.user_id = (SELECT auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- 7. Private Storage Bucket `receipts`
--    Menyimpan foto nota/struk ({shop_id}/{tx_id}_receipt.jpg) dan
--    bukti bayar QRIS/transfer ({shop_id}/{tx_id}_payment.jpg) secara privat.
--    Diakses melalui Signed URL berdurasi singkat (5 menit).
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'receipts',
  'receipts',
  false,
  4194304, -- 4 MB (4 * 1024 * 1024 bytes)
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  name               = EXCLUDED.name,
  public             = EXCLUDED.public,
  file_size_limit    = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ----------------------------------------------------------------------------
-- 8. Storage Policies pada storage.objects (SELECT, INSERT, UPDATE)
--    Catatan: storage.objects di Supabase sudah mengaktifkan RLS secara bawaan
--    dan dimiliki oleh supabase_storage_admin, sehingga tidak perlu menjalankan
--    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY.
--
--    Validasi path ketat:
--      - Hanya bucket `receipts`
--      - Tepat 1 level folder: `{shop_id}/{filename}` (menolak root file & nested folder)
--      - Nama file tidak boleh kosong, `.`, atau `..`
--      - `{shop_id}` wajib milik pengguna terautentikasi di public.shops
--      - UPDATE memeriksa kepemilikan pada objek lama (USING) dan objek baru (WITH CHECK)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "receipts_select_own" ON storage.objects;
CREATE POLICY "receipts_select_own"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'receipts'
    AND array_length(storage.foldername(name), 1) = 1
    AND array_length(string_to_array(name, '/'), 1) = 2
    AND btrim((string_to_array(name, '/'))[2]) <> ''
    AND (string_to_array(name, '/'))[2] NOT IN ('.', '..')
    AND EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id::text = (storage.foldername(name))[1]
        AND s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "receipts_insert_own" ON storage.objects;
CREATE POLICY "receipts_insert_own"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'receipts'
    AND array_length(storage.foldername(name), 1) = 1
    AND array_length(string_to_array(name, '/'), 1) = 2
    AND btrim((string_to_array(name, '/'))[2]) <> ''
    AND (string_to_array(name, '/'))[2] NOT IN ('.', '..')
    AND EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id::text = (storage.foldername(name))[1]
        AND s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "receipts_update_own" ON storage.objects;
CREATE POLICY "receipts_update_own"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'receipts'
    AND array_length(storage.foldername(name), 1) = 1
    AND array_length(string_to_array(name, '/'), 1) = 2
    AND btrim((string_to_array(name, '/'))[2]) <> ''
    AND (string_to_array(name, '/'))[2] NOT IN ('.', '..')
    AND EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id::text = (storage.foldername(name))[1]
        AND s.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    bucket_id = 'receipts'
    AND array_length(storage.foldername(name), 1) = 1
    AND array_length(string_to_array(name, '/'), 1) = 2
    AND btrim((string_to_array(name, '/'))[2]) <> ''
    AND (string_to_array(name, '/'))[2] NOT IN ('.', '..')
    AND EXISTS (
      SELECT 1
      FROM public.shops s
      WHERE s.id::text = (storage.foldername(name))[1]
        AND s.user_id = (SELECT auth.uid())
    )
  );

COMMIT;
