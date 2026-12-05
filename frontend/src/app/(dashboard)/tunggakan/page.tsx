"use client";

import { AlertCircle, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useDashboard } from "@/components/DashboardProvider";
import { SplitWords } from "@/components/SplitWords";
import { StaggerList } from "@/components/StaggerList";
import { TransactionCard } from "@/components/TransactionCard";
import {
  ApiError,
  listTransactions,
  payTransaction,
  updateLaundryStatus,
} from "@/lib/api-client";
import { formatRupiah, transactionTitle } from "@/lib/format";
import type { LaundryStatus, PaymentMethod, Transaction } from "@/lib/types";

type TunggakanFilter = "unpaid" | "stale_unpicked" | "in_progress";

interface FilterDef {
  id: TunggakanFilter;
  label: string;
  emptyTitle: string;
  emptyBody: string;
}

const FILTERS: FilterDef[] = [
  {
    id: "unpaid",
    label: "Belum Bayar",
    emptyTitle: "Tidak ada tagihan belum bayar",
    emptyBody: "Semua transaksi laundry saat ini sudah berstatus lunas.",
  },
  {
    id: "stale_unpicked",
    label: "Belum Diambil >3 Hari",
    emptyTitle: "Tidak ada cucian menumpuk >3 hari",
    emptyBody: "Semua cucian selesai dalam 3 hari terakhir sudah terpantau rapi.",
  },
  {
    id: "in_progress",
    label: "Diproses",
    emptyTitle: "Tidak ada cucian yang sedang diproses",
    emptyBody: "Pesanan baru yang dicatat di Tab Catat akan muncul di sini.",
  },
];

export default function TunggakanPage() {
  const { shop, refreshVersion, triggerRefresh, openWhatsAppModal, showSmartToast } =
    useDashboard();

  const [activeFilter, setActiveFilter] = useState<TunggakanFilter>("unpaid");
  const [items, setItems] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadList = useCallback(async (filter: TunggakanFilter, signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const params =
        filter === "unpaid"
          ? { payment_status: "BELUM_BAYAR" as const, limit: 100 }
          : filter === "stale_unpicked"
            ? { stale_unpicked_days: 3, limit: 100 }
            : { laundry_status: "DIPROSES" as const, limit: 100 };

      const res = await listTransactions(params, signal);
      if (signal?.aborted) return;
      setItems(res.items);
    } catch (err: unknown) {
      if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
      setError(
        err instanceof ApiError ? err.message : "Gagal memuat daftar tunggakan & status cucian.",
      );
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!shop) return;
    const controller = new AbortController();
    void loadList(activeFilter, controller.signal);
    return () => controller.abort();
  }, [shop, activeFilter, loadList, refreshVersion]);

  const totalNominal = useMemo(
    () => items.reduce((sum, tx) => sum + tx.total_idr, 0),
    [items],
  );

  const activeFilterMeta = FILTERS.find((f) => f.id === activeFilter) ?? FILTERS[0];

  const handlePay = async (tx: Transaction, method: PaymentMethod) => {
    setActionError(null);
    try {
      const updated = await payTransaction(tx.id, { payment_method: method });
      // triggerRefresh() memicu pembaruan ringkasan harian & loadList satu kali (tanpa double-fetch).
      triggerRefresh();
      showSmartToast({
        message: `Lunas · ${updated.receipt_code} ${transactionTitle(updated)}`,
        transaction: updated,
        waTemplate: "nota",
        waLabel: "Kirim Nota WA",
      });
    } catch (err: unknown) {
      setActionError(
        err instanceof ApiError ? err.message : "Gagal memperbarui status pelunasan.",
      );
    }
  };

  const handleStatusUpdate = async (tx: Transaction, nextStatus: LaundryStatus) => {
    setActionError(null);
    try {
      const updated = await updateLaundryStatus(tx.id, { laundry_status: nextStatus });
      triggerRefresh();

      if (nextStatus === "SELESAI") {
        // Tawarkan 1-tap Kabar Selesai ke WA sesuai status bayar pelanggan
        showSmartToast({
          message: `Cucian selesai · ${transactionTitle(updated)}`,
          transaction: updated,
          waTemplate:
            updated.payment_status === "LUNAS" ? "ambil_lunas" : "selesai_pengingat",
          waLabel: "Kabar Selesai WA",
        });
      } else {
        showSmartToast({
          message: `Ditandai diambil · ${updated.receipt_code} ${transactionTitle(updated)}`,
        });
      }
    } catch (err: unknown) {
      setActionError(
        err instanceof ApiError ? err.message : "Gagal memperbarui status cucian.",
      );
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <SplitWords
            as="h1"
            immediate
            text="Tunggakan & Status Cucian"
            className="text-lg font-bold tracking-tight text-[#111827] sm:text-xl"
          />
          <p className="num-tabular mt-0.5 text-xs text-[#525B65]">
            {loading
              ? "Memuat daftar..."
              : activeFilter === "unpaid"
                ? `${items.length} tagihan · total ${formatRupiah(totalNominal)}`
                : `${items.length} cucian pada kategori ini`}
          </p>
        </div>

        <button
          type="button"
          onClick={triggerRefresh}
          aria-label="Muat ulang daftar tunggakan"
          className="press-feedback flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65] hover:text-[#0F766E]"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* 3 Filter Pill Independen */}
      <div
        role="tablist"
        aria-label="Filter status tunggakan dan cucian"
        className="flex flex-wrap gap-2"
      >
        {FILTERS.map((filter) => {
          const active = activeFilter === filter.id;
          const isOverduePill = filter.id === "stale_unpicked";
          return (
            <button
              key={filter.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setActionError(null);
                setActiveFilter(filter.id);
              }}
              className={`press-feedback min-h-[44px] rounded-full border px-4 text-xs font-bold transition-colors ${
                active
                  ? isOverduePill
                    ? "border-[#B91C1C] bg-[#FEE2E2] text-[#B91C1C]"
                    : filter.id === "unpaid"
                      ? "border-[#B45309] bg-[#FEF3C7] text-[#B45309]"
                      : "border-[#0F766E] bg-[#0F766E] text-[#FFFFFF]"
                  : "border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65] hover:border-[#0F766E]/40 hover:text-[#111827]"
              }`}
            >
              {filter.label}
            </button>
          );
        })}
      </div>

      {(error || actionError) && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/70 p-3 text-xs text-[#B91C1C]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error || actionError}</span>
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="space-y-2.5">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="ledger-card h-[142px] animate-pulse bg-[#FFFFFF] p-4" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="ledger-card p-6 text-center">
          <p className="text-sm font-bold text-[#111827]">{activeFilterMeta.emptyTitle}</p>
          <p className="mt-1 text-xs leading-relaxed text-[#525B65]">
            {activeFilterMeta.emptyBody}
          </p>
        </div>
      ) : (
        <StaggerList animateKey={activeFilter} className="space-y-3">
          {items.map((tx) => (
            <TransactionCard
              key={tx.id}
              transaction={tx}
              shopName={shop?.shop_name || "Laundry"}
              showActions
              onPay={handlePay}
              onUpdateStatus={handleStatusUpdate}
              onOpenWhatsApp={openWhatsAppModal}
            />
          ))}
        </StaggerList>
      )}
    </div>
  );
}
