-- ============================================================================
-- CatatResik — Migration 004: Performance Indexes (Opsional & Idempotent)
-- Target       : Supabase PostgreSQL 17 (ap-southeast-1)
-- Branch/Scope : feat/database (supabase/migrations/004_performance_indexes.sql)
-- Author       : Tim TechVibe — Jogja AI Innovation Sprint 2026
--
-- Tujuan:
--   Mempercepat query operasional yang sering dipanggil di Tab 2 (Tunggakan & Status)
--   serta Smart QRIS Auto-Matcher tanpa mengubah kontrak skema, RLS, atau view.
--   Aman dijalankan ulang (IF NOT EXISTS).
-- ============================================================================

BEGIN;

-- Partial index untuk Tab 2 filter "Diproses" (laundry_status = 'DIPROSES' ORDER BY created_at DESC)
CREATE INDEX IF NOT EXISTS idx_tx_shop_in_progress
  ON public.transactions (shop_id, created_at DESC)
  WHERE laundry_status = 'DIPROSES';

-- Partial index terurut terbaru untuk Tab 2 "Belum Bayar" & 20 tagihan terbaru Smart QRIS Auto-Matcher
CREATE INDEX IF NOT EXISTS idx_tx_shop_unpaid_created
  ON public.transactions (shop_id, created_at DESC)
  WHERE payment_status = 'BELUM_BAYAR';

COMMIT;

