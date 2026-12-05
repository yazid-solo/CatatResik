-- ============================================================================
-- CatatResik — Migration 003: Seed Katalog Resmi UMKM Laundry WF Express
-- Target       : Supabase PostgreSQL 17 (ap-southeast-1)
-- Branch/Scope : feat/database (supabase/migrations/003_seed_wf_express.sql)
-- Author       : Tim TechVibe — Jogja AI Innovation Sprint 2026
--
-- Prasyarat WAJIB sebelum menjalankan file ini:
--   1. 001_schema_and_views.sql dan 002_rls_and_storage.sql sudah dijalankan.
--   2. Akun Auth pilot resmi `wfexpress@gmail.com` SUDAH dibuat melalui
--      Supabase Dashboard -> Authentication -> Users.
--
-- Kebijakan Seed Aman & Idempotent:
--   - Tidak ada UUID hardcode dan tidak membuat akun Auth via SQL.
--   - Jika akun `wfexpress@gmail.com` belum ada, eksekusi dihentikan dengan error jelas.
--   - Memasukkan tepat 6 layanan aktif resmi WF Express + 1 layanan draft non-aktif
--     (`Antar-Jemput` tanpa harga asumsi karena tarif lapangan belum dikonfirmasi).
--   - Menggunakan ON CONFLICT ... DO NOTHING agar aman dijalankan ulang tanpa
--     duplikasi dan TIDAK menimpa perubahan harga/alias yang sudah disesuaikan pemilik.
--   - Nol data tiruan: tidak ada pelanggan palsu, nomor WA palsu, transaksi tiruan,
--     maupun bukti bayar palsu.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_pilot_email  CONSTANT text := 'wfexpress@gmail.com';
  v_user_id      uuid;
  v_shop_id      uuid;
  v_inserted_cnt integer := 0;
BEGIN
  -- 1. Ambil user_id secara dinamis dari auth.users berdasarkan email resmi akun pilot WF Express.
  SELECT u.id
  INTO v_user_id
  FROM auth.users u
  WHERE lower(u.email) = v_pilot_email
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION
      'Seed dibatalkan: akun Auth "%" belum ditemukan di auth.users. Buat akun tersebut terlebih dahulu melalui Supabase Dashboard -> Authentication -> Users, lalu jalankan ulang 003_seed_wf_express.sql.',
      v_pilot_email;
  END IF;

  -- 2. Pastikan profil toko WF Express tersedia untuk user_id tersebut (tanpa menimpa jika sudah ada).
  --    wa_number dibiarkan NULL (dilarang mengisi nomor WhatsApp palsu).
  INSERT INTO public.shops (user_id, shop_name, wa_number)
  VALUES (v_user_id, 'Laundry WF Express', NULL)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT s.id
  INTO v_shop_id
  FROM public.shops s
  WHERE s.user_id = v_user_id;

  IF v_shop_id IS NULL THEN
    RAISE EXCEPTION
      'Seed dibatalkan: gagal menemukan atau membuat baris public.shops untuk user_id %.',
      v_user_id;
  END IF;

  -- 3. Seed tepat 6 paket aktif resmi WF Express + 1 layanan draft Antar-Jemput.
  --    ON CONFLICT (shop_id, name) DO NOTHING mencegah duplikasi saat dijalankan berulang
  --    sekaligus melindungi penyesuaian tarif/alias yang sudah dilakukan pemilik toko.
  INSERT INTO public.service_prices (
    shop_id,
    name,
    category,
    unit,
    pricing_type,
    price_idr,
    min_price_idr,
    max_price_idr,
    quick_prices,
    aliases,
    is_active
  )
  VALUES
    -- 6 Paket Aktif (Katalog Resmi WhatsApp Business Laundry WF Express)
    (
      v_shop_id,
      'One day (R1)',
      'kiloan',
      'kg',
      'fixed',
      8000,
      NULL,
      NULL,
      '{}'::integer[],
      ARRAY['r1', 'one day', '1 hari', 'sehari', 'besok jadi'],
      true
    ),
    (
      v_shop_id,
      'Two Day (R2)',
      'kiloan',
      'kg',
      'fixed',
      7000,
      NULL,
      NULL,
      '{}'::integer[],
      ARRAY['r2', 'two day', '2 hari', 'reguler', 'cuci setrika reguler', 'cuci reguler', 'biasa'],
      true
    ),
    (
      v_shop_id,
      'Express Subuh',
      'express',
      'kg',
      'fixed',
      15000,
      NULL,
      NULL,
      '{}'::integer[],
      ARRAY['express subuh', 'subuh', 'express', 'kilat'],
      true
    ),
    (
      v_shop_id,
      'Hanger',
      'satuan',
      'pcs',
      'fixed',
      10000,
      NULL,
      NULL,
      '{}'::integer[],
      ARRAY['hanger', 'gantung', 'gantungan'],
      true
    ),
    (
      v_shop_id,
      'Sprei',
      'satuan',
      'pcs',
      'range',
      NULL,
      8000,
      15000,
      ARRAY[8000, 10000, 12000, 15000],
      ARRAY['sprei', 'seprei'],
      true
    ),
    (
      v_shop_id,
      'Bed Cover',
      'satuan',
      'pcs',
      'range',
      NULL,
      25000,
      40000,
      ARRAY[25000, 30000, 35000, 40000],
      ARRAY['bed cover', 'bc', 'bedcover'],
      true
    ),
    -- 1 Layanan Draft Non-Aktif (menunggu konfirmasi tarif lapangan; tanpa harga asumsi)
    (
      v_shop_id,
      'Antar-Jemput',
      'antar_jemput',
      'trip',
      'range',
      NULL,
      NULL,
      NULL,
      '{}'::integer[],
      ARRAY['antar jemput', 'antar', 'jemput', 'ongkir', 'delivery'],
      false
    )
  ON CONFLICT (shop_id, name) DO NOTHING;

  GET DIAGNOSTICS v_inserted_cnt = ROW_COUNT;

  RAISE NOTICE
    'Seed WF Express selesai untuk shop_id=% (akun=%). Baris layanan baru yang ditambahkan: % (total katalog standar: 6 aktif + 1 draft).',
    v_shop_id, v_pilot_email, v_inserted_cnt;
END
$$;

COMMIT;
