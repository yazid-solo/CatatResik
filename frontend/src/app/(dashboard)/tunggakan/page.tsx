"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { AlertCircle, RefreshCw, Search, X } from "lucide-react";
import { motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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
import { SPRING_TAB } from "@/lib/motion-presets";
import type { LaundryStatus, PaymentMethod, Transaction } from "@/lib/types";
import { getCachedView, setCachedView } from "@/lib/view-cache";

gsap.registerPlugin(ScrollTrigger);

type TunggakanFilter = "unpaid" | "stale_unpicked" | "in_progress";

interface CachedTunggakan {
  items: Transaction[];
}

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
  const {
    shop,
    refreshVersion,
    lastPatchedTransaction,
    attachingProofTxId,
    triggerRefresh,
    openAttachProofCamera,
    openWhatsAppModal,
    updateCustomerWa,
    showSmartToast,
  } = useDashboard();

  const [activeFilter, setActiveFilter] = useState<TunggakanFilter>("unpaid");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const activeQueryKey = `${activeFilter}:${debouncedSearch}`;
  const initialCached = getCachedView<CachedTunggakan>(shop?.id, `tunggakan:${activeQueryKey}`);

  const [items, setItems] = useState<Transaction[]>(() => initialCached?.items ?? []);
  const [resolvedKey, setResolvedKey] = useState<string>(() =>
    initialCached ? activeQueryKey : "",
  );
  const resolvedKeyRef = useRef<string>(initialCached ? activeQueryKey : "");
  const [skipNextListAnim, setSkipNextListAnim] = useState<boolean>(() => Boolean(initialCached));
  const [loading, setLoading] = useState<boolean>(() => initialCached === null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadList = useCallback(
    async (filter: TunggakanFilter, search: string, shopId: string, signal?: AbortSignal) => {
      const targetKey = `${filter}:${search}`;
      const cached = getCachedView<CachedTunggakan>(shopId, `tunggakan:${targetKey}`);
      if (cached) {
        const shouldSkip = resolvedKeyRef.current === targetKey || resolvedKeyRef.current === "";
        resolvedKeyRef.current = targetKey;
        setItems(cached.items);
        setSkipNextListAnim(shouldSkip);
        setResolvedKey(targetKey);
      }

      setLoading(true);
      setError(null);
      try {
        const baseParams =
          filter === "unpaid"
            ? { payment_status: "BELUM_BAYAR" as const, limit: 100 }
            : filter === "stale_unpicked"
              ? { stale_unpicked_days: 3, limit: 100 }
              : { laundry_status: "DIPROSES" as const, limit: 100 };

        const res = await listTransactions(
          search ? { ...baseParams, search } : baseParams,
          signal,
        );
        if (signal?.aborted) return;
        const shouldSkip = resolvedKeyRef.current === targetKey;
        resolvedKeyRef.current = targetKey;
        setItems(res.items);
        setCachedView<CachedTunggakan>(shopId, `tunggakan:${targetKey}`, { items: res.items });
        setSkipNextListAnim(shouldSkip);
        setResolvedKey(targetKey);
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
    },
    [],
  );

  useEffect(() => {
    if (!shop) return;
    const controller = new AbortController();
    void loadList(activeFilter, debouncedSearch, shop.id, controller.signal);
    return () => controller.abort();
  }, [shop, activeFilter, debouncedSearch, loadList, refreshVersion]);

  useEffect(() => {
    if (!lastPatchedTransaction) return;
    setItems((prev) =>
      prev.map((tx) => (tx.id === lastPatchedTransaction.id ? lastPatchedTransaction : tx)),
    );
  }, [lastPatchedTransaction]);

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      ScrollTrigger.refresh();
    }, 260);
    return () => window.clearTimeout(timerId);
  }, [resolvedKey, items.length, loading]);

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
    <section
      aria-label="Daftar tunggakan dan status cucian"
      className="flex flex-1 flex-col rounded-2xl border border-[#FFFFFF]/90 bg-[#FFFFFF]/88 p-4 shadow-[0_8px_28px_-14px_rgba(15,118,110,0.14),0_1px_3px_rgba(17,24,39,0.04)] ring-1 ring-[#E5E7E2]/85 sm:p-5 lg:min-h-[calc(100dvh-7.5rem)] lg:p-6"
    >
      <div className="space-y-3.5 border-b border-[#E5E7E2]/80 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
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
            className="glassy-pill group press-feedback flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#525B65] hover:text-[#0F766E]"
          >
            <RefreshCw
              className={`h-4 w-4 transition-transform duration-300 ${
                loading ? "animate-spin text-[#0F766E]" : "group-hover:rotate-45"
              }`}
            />
          </button>
        </div>

        {/* 3 Filter Pill Glassmorphism Independen dengan pendaran semantik & transisi spring */}
        <div
          role="tablist"
          aria-label="Filter status tunggakan dan cucian"
          className="glassy-tab-track inline-flex max-w-full flex-wrap gap-1 rounded-[22px] p-1 sm:rounded-full"
        >
          {FILTERS.map((filter) => {
            const active = activeFilter === filter.id;
            const isOverduePill = filter.id === "stale_unpicked";
            const activePillClass = isOverduePill
              ? "glassy-tab-active-crimson"
              : filter.id === "unpaid"
                ? "glassy-tab-active-amber"
                : "glassy-tab-active-solid-teal";
            const activeTextClass = isOverduePill
              ? "text-[#B91C1C]"
              : filter.id === "unpaid"
                ? "text-[#B45309]"
                : "text-[#FFFFFF]";
            const glowBarClass = isOverduePill
              ? "bg-[#DC2626] shadow-[0_0_7px_rgba(220,38,38,0.85)]"
              : filter.id === "unpaid"
                ? "bg-[#D97706] shadow-[0_0_7px_rgba(217,119,6,0.85)]"
                : "bg-[#99F6E4] shadow-[0_0_8px_rgba(153,246,228,0.95)]";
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
                className={`press-feedback relative inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-full px-4 text-xs font-bold transition-colors duration-200 ${
                  active ? activeTextClass : "text-[#525B65] hover:text-[#111827]"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="tunggakan-filter-pill"
                    transition={SPRING_TAB}
                    aria-hidden="true"
                    className={`absolute inset-0 rounded-full ${activePillClass}`}
                  />
                )}
                <span className="relative z-10 whitespace-nowrap">{filter.label}</span>
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute bottom-[3px] left-1/2 z-10 h-[2.5px] w-6 -translate-x-1/2 rounded-full transition-all duration-200 ${
                    active ? `${glowBarClass} scale-x-100 opacity-100` : "scale-x-0 opacity-0"
                  }`}
                />
              </button>
            );
          })}
        </div>

        {/* Pencarian pelanggan / kode nota di daftar tunggakan & status */}
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[#525B65]"
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            maxLength={100}
            placeholder="Cari nama pelanggan, #CR-001, atau no. WA..."
            aria-label="Cari daftar tunggakan dan status cucian"
            className="glassy-search-input min-h-[44px] w-full rounded-full pr-10 pl-10.5 text-xs text-[#111827] placeholder:text-[#525B65]/80 sm:text-sm"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput("")}
              aria-label="Hapus pencarian"
              className="absolute top-1/2 right-2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[#525B65] hover:bg-[#0F766E]/10 hover:text-[#111827]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {(error || actionError) && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/70 p-3 text-xs text-[#B91C1C]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error || actionError}</span>
        </div>
      )}

      <div className="relative mt-4 flex flex-1 flex-col">
        {loading && resolvedKey !== "" && (
          <div aria-hidden="true" className="ledger-refresh-bar mb-3" />
        )}

        {loading && resolvedKey === "" ? (
          <div className="space-y-3">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-[142px] animate-pulse rounded-[14px] border border-[#E5E7E2] bg-[#F7F8F6]/80 p-4"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div
            className={`flex flex-1 flex-col items-center justify-center rounded-[14px] border border-dashed border-[#E5E7E2] bg-[#F7F8F6]/60 px-6 py-12 text-center transition-opacity duration-200 ${
              loading && resolvedKey !== activeQueryKey ? "opacity-60" : "opacity-100"
            }`}
          >
            <p className="text-sm font-bold text-[#111827] sm:text-[15px]">
              {activeFilterMeta.emptyTitle}
            </p>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#525B65] sm:text-[13px]">
              {activeFilterMeta.emptyBody}
            </p>
          </div>
        ) : (
          <div
            className={`transition-opacity duration-200 ${
              loading && resolvedKey !== activeQueryKey ? "opacity-60" : "opacity-100"
            }`}
          >
            <StaggerList
              animateKey={resolvedKey || activeQueryKey}
              skipInitialAnimation={skipNextListAnim}
              className="space-y-3"
            >
              {items.map((tx, idx) => (
                <TransactionCard
                  key={tx.id}
                  index={idx}
                  transaction={tx}
                  shopName={shop?.shop_name || "Laundry"}
                  showActions
                  attachingProof={attachingProofTxId === tx.id}
                  onPay={handlePay}
                  onUpdateStatus={handleStatusUpdate}
                  onUpdateContact={(target, nextWa) => updateCustomerWa(target.id, nextWa)}
                  onAttachProof={openAttachProofCamera}
                  onOpenWhatsApp={openWhatsAppModal}
                />
              ))}
            </StaggerList>
          </div>
        )}
      </div>
    </section>
  );
}
