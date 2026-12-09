"use client";

import {
  AlertCircle,
  Edit3,
  Loader2,
  Plus,
  Power,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { STAGGER_CARD_VARIANTS, StaggerList } from "@/components/StaggerList";
import {
  ApiError,
  createPrice,
  deletePrice,
  listPrices,
  updatePrice,
} from "@/lib/api-client";
import {
  CATEGORY_LABEL,
  formatRupiah,
  formatRupiahShort,
  parseRupiahInput,
  UNIT_LABEL,
} from "@/lib/format";
import {
  HOVER_LIFT_TRANSITION,
  OVERLAY_TRANSITION,
  SPRING_LAYOUT,
  SPRING_SHEET,
  useFinePointer,
} from "@/lib/motion-presets";
import { MAX_ALIASES, MAX_IDR_AMOUNT, MAX_QUICK_PRICES } from "@/lib/security";
import type {
  PricingType,
  ServiceCategory,
  ServicePrice,
  ServicePriceInput,
  ServiceUnit,
} from "@/lib/types";
import { getCachedView, setCachedView } from "@/lib/view-cache";

interface PriceCatalogManagerProps {
  shopId?: string | null;
  onCatalogChanged?: () => void;
}

const CATEGORIES: ServiceCategory[] = [
  "kiloan",
  "express",
  "satuan",
  "antar_jemput",
  "lainnya",
];
const UNITS: ServiceUnit[] = ["kg", "pcs", "trip"];

interface FormState {
  name: string;
  category: ServiceCategory;
  unit: ServiceUnit;
  pricing_type: PricingType;
  price_text: string;
  min_price_text: string;
  max_price_text: string;
  quick_prices_text: string;
  aliases_text: string;
  is_active: boolean;
}

const EMPTY_FORM: FormState = {
  name: "",
  category: "kiloan",
  unit: "kg",
  pricing_type: "fixed",
  price_text: "",
  min_price_text: "",
  max_price_text: "",
  quick_prices_text: "",
  aliases_text: "",
  is_active: true,
};

function priceToForm(item: ServicePrice): FormState {
  return {
    name: item.name,
    category: item.category,
    unit: item.unit,
    pricing_type: item.pricing_type,
    price_text: item.price_idr !== null ? String(item.price_idr) : "",
    min_price_text: item.min_price_idr !== null ? String(item.min_price_idr) : "",
    max_price_text: item.max_price_idr !== null ? String(item.max_price_idr) : "",
    quick_prices_text: item.quick_prices.join(", "),
    aliases_text: item.aliases.join(", "),
    is_active: item.is_active,
  };
}

function parseQuickPrices(raw: string): number[] {
  const parts = raw
    .split(/[,\n;]+/)
    .map((s) => parseRupiahInput(s))
    .filter((v): v is number => v !== null && v >= 0);
  return Array.from(new Set(parts)).sort((a, b) => a - b);
}

function parseAliases(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,\n;]+/)) {
    const cleaned = part.trim().toLowerCase();
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

/**
 * Manajemen Daftar Harga Multi-Tenant (Tab 3 Mode `Daftar Harga`).
 * Memuat `GET /api/v1/prices?include_inactive=true` agar layanan aktif maupun draft non-aktif
 * tetap tampil dan bisa diisi tarif lalu diaktifkan oleh pemilik usaha.
 */
export function PriceCatalogManager({ shopId, onCatalogChanged }: PriceCatalogManagerProps) {
  const initialCachedPrices = getCachedView<ServicePrice[]>(shopId, "prices:all");
  const [prices, setPrices] = useState<ServicePrice[]>(() => initialCachedPrices ?? []);
  const [loading, setLoading] = useState<boolean>(() => initialCachedPrices === null);
  const [hydratedFromCache] = useState<boolean>(() => initialCachedPrices !== null);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ServicePrice | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const busyRef = useRef(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const finePointer = useFinePointer();

  const fetchPrices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listPrices(true);
      setPrices(data);
      setCachedView(shopId, "prices:all", data);
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat daftar harga layanan.");
    } finally {
      setLoading(false);
    }
  }, [shopId]);

  useEffect(() => {
    void fetchPrices();
  }, [fetchPrices]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) setModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen, saving]);

  const openCreateModal = () => {
    setEditingItem(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (item: ServicePrice, forceActive = false) => {
    setEditingItem(item);
    setForm({
      ...priceToForm(item),
      is_active: forceActive ? true : item.is_active,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleToggleActive = async (item: ServicePrice) => {
    if (busyRef.current) return;
    // Jika draft belum punya harga dan ingin diaktifkan, arahkan ke modal edit untuk isi tarif dulu.
    const missingFixedPrice = item.pricing_type === "fixed" && item.price_idr === null;
    const missingRangePrice =
      item.pricing_type === "range" &&
      (item.min_price_idr === null || item.max_price_idr === null);

    if (!item.is_active && (missingFixedPrice || missingRangePrice)) {
      openEditModal(item, true);
      return;
    }

    busyRef.current = true;
    setBusyId(item.id);
    setError(null);
    try {
      await updatePrice(item.id, { is_active: !item.is_active });
      await fetchPrices();
      onCatalogChanged?.();
    } catch (err: unknown) {
      setError(
        err instanceof ApiError ? err.message : "Gagal mengubah status aktif layanan.",
      );
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  };

  const handleDelete = async (item: ServicePrice) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyId(item.id);
    setError(null);
    try {
      await deletePrice(item.id);
      setConfirmDeleteId(null);
      await fetchPrices();
      onCatalogChanged?.();
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : "Gagal menghapus layanan.");
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving || savingRef.current) return;
    setFormError(null);

    const name = form.name.trim();
    if (!name) {
      setFormError("Nama layanan wajib diisi.");
      return;
    }

    const priceIdr = form.pricing_type === "fixed" ? parseRupiahInput(form.price_text) : null;
    const minPriceIdr =
      form.pricing_type === "range" ? parseRupiahInput(form.min_price_text) : null;
    const maxPriceIdr =
      form.pricing_type === "range" ? parseRupiahInput(form.max_price_text) : null;

    if (form.pricing_type === "fixed") {
      if (form.is_active && priceIdr === null) {
        setFormError("Layanan aktif bertipe Harga Tetap wajib memiliki nominal tarif.");
        return;
      }
      if (priceIdr !== null && priceIdr > MAX_IDR_AMOUNT) {
        setFormError(`Tarif tidak boleh melebihi ${formatRupiah(MAX_IDR_AMOUNT)}.`);
        return;
      }
    }

    if (form.pricing_type === "range") {
      if ((minPriceIdr === null) !== (maxPriceIdr === null)) {
        setFormError("Harga minimum dan maksimum harus diisi keduanya atau dikosongkan keduanya.");
        return;
      }
      if (form.is_active && (minPriceIdr === null || maxPriceIdr === null)) {
        setFormError("Layanan aktif bertipe Harga Rentang wajib memiliki harga minimum & maksimum.");
        return;
      }
      if (
        (minPriceIdr !== null && minPriceIdr > MAX_IDR_AMOUNT) ||
        (maxPriceIdr !== null && maxPriceIdr > MAX_IDR_AMOUNT)
      ) {
        setFormError(`Tarif rentang tidak boleh melebihi ${formatRupiah(MAX_IDR_AMOUNT)}.`);
        return;
      }
      if (minPriceIdr !== null && maxPriceIdr !== null && maxPriceIdr < minPriceIdr) {
        setFormError("Harga maksimum harus lebih besar atau sama dengan harga minimum.");
        return;
      }
    }

    const parsedQuickPrices =
      form.pricing_type === "range" ? parseQuickPrices(form.quick_prices_text) : [];
    if (parsedQuickPrices.length > MAX_QUICK_PRICES) {
      setFormError(`Pilihan cepat 1-tap maksimal ${MAX_QUICK_PRICES} nominal.`);
      return;
    }
    if (parsedQuickPrices.some((p) => p > MAX_IDR_AMOUNT)) {
      setFormError(`Nominal pilihan cepat tidak boleh melebihi ${formatRupiah(MAX_IDR_AMOUNT)}.`);
      return;
    }

    const parsedAliases = parseAliases(form.aliases_text);
    if (parsedAliases.length > MAX_ALIASES) {
      setFormError(`Singkatan maksimal ${MAX_ALIASES} kata.`);
      return;
    }

    const payload: ServicePriceInput = {
      name,
      category: form.category,
      unit: form.unit,
      pricing_type: form.pricing_type,
      price_idr: form.pricing_type === "fixed" ? priceIdr : null,
      min_price_idr: form.pricing_type === "range" ? minPriceIdr : null,
      max_price_idr: form.pricing_type === "range" ? maxPriceIdr : null,
      quick_prices: parsedQuickPrices,
      aliases: parsedAliases,
      is_active: form.is_active,
    };

    savingRef.current = true;
    setSaving(true);
    try {
      if (editingItem) {
        await updatePrice(editingItem.id, payload);
      } else {
        await createPrice(payload);
      }
      setModalOpen(false);
      await fetchPrices();
      onCatalogChanged?.();
    } catch (err: unknown) {
      setFormError(
        err instanceof ApiError ? err.message : "Gagal menyimpan layanan ke katalog toko.",
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs leading-relaxed text-[#525B65]">
            Perubahan tarif dan singkatan langsung dipakai saat pencatatan suara &amp;
            foto berikutnya.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="press-feedback inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[12px] bg-[#0F766E] px-4 text-xs font-bold text-[#FFFFFF] hover:bg-[#115E59]"
        >
          <Plus className="h-4 w-4" />
          Tambah Layanan
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/70 p-3 text-xs text-[#B91C1C]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && prices.length > 0 && (
        <div aria-hidden="true" className="ledger-refresh-bar" />
      )}

      {loading && prices.length === 0 ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-[132px] animate-pulse rounded-[14px] border border-[#E5E7E2] bg-[#F7F8F6]/80 p-4"
            />
          ))}
        </div>
      ) : prices.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-[14px] border border-dashed border-[#E5E7E2] bg-[#F7F8F6]/60 px-6 py-12 text-center">
          <p className="text-sm font-bold text-[#111827]">Daftar harga masih kosong</p>
          <p className="mt-1.5 max-w-md text-xs text-[#525B65]">
            Tambahkan layanan kiloan atau satuan agar kalkulasi otomatis berjalan akurat.
          </p>
        </div>
      ) : (
        <StaggerList
          animateKey="price-catalog"
          skipInitialAnimation={hydratedFromCache}
          className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2"
        >
          {prices.map((item, idx) => {
            const isBusy = busyId === item.id;
            const isDraft = !item.is_active;

            return (
              <motion.article
                key={item.id}
                layout="position"
                custom={idx}
                variants={STAGGER_CARD_VARIANTS}
                whileHover={
                  finePointer
                    ? {
                        y: -2,
                        transition: HOVER_LIFT_TRANSITION,
                      }
                    : undefined
                }
                transition={{ layout: SPRING_LAYOUT }}
                data-stagger-card
                className={`ledger-card ledger-card-interactive flex h-full flex-col justify-between p-4 ${
                  isDraft ? "border-dashed bg-[#F7F8F6]/70" : ""
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-sm font-bold text-[#111827]">{item.name}</h3>
                      <span className="rounded-full bg-[#F7F8F6] px-2 py-0.5 text-[10px] font-semibold text-[#525B65]">
                        {CATEGORY_LABEL[item.category]}
                      </span>
                      {isDraft ? (
                        <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#B45309]">
                          Draft · Non-aktif
                        </span>
                      ) : (
                        <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#15803D]">
                          Aktif
                        </span>
                      )}
                    </div>

                    {/* Tarif */}
                    <p className="num-tabular mt-1.5 text-sm font-bold text-[#0F766E]">
                      {item.pricing_type === "fixed" ? (
                        item.price_idr !== null ? (
                          <>
                            {formatRupiah(item.price_idr)}{" "}
                            <span className="text-xs font-medium text-[#525B65]">
                              / {UNIT_LABEL[item.unit]}
                            </span>
                          </>
                        ) : (
                          <span className="text-xs font-semibold text-[#B45309]">
                            Tarif belum diisi
                          </span>
                        )
                      ) : item.min_price_idr !== null && item.max_price_idr !== null ? (
                        <>
                          {formatRupiah(item.min_price_idr)} – {formatRupiah(item.max_price_idr)}{" "}
                          <span className="text-xs font-medium text-[#525B65]">
                            / {UNIT_LABEL[item.unit]} (rentang)
                          </span>
                        </>
                      ) : (
                        <span className="text-xs font-semibold text-[#B45309]">
                          Tarif rentang belum diisi — ketuk Edit untuk mengaktifkan
                        </span>
                      )}
                    </p>

                    {/* Opsi cepat harga rentang */}
                    {item.pricing_type === "range" && item.quick_prices.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        <span className="text-[10px] font-semibold text-[#525B65]">
                          Tombol cepat:
                        </span>
                        {item.quick_prices.map((qp) => (
                          <span
                            key={qp}
                            className="num-tabular rounded-[6px] border border-[#E5E7E2] bg-[#FFFFFF] px-1.5 py-0.5 text-[10px] font-semibold text-[#111827]"
                          >
                            {formatRupiahShort(qp)}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Chip Aliases */}
                    {item.aliases.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        <Tag className="mr-0.5 h-3 w-3 shrink-0 text-[#525B65]" />
                        {item.aliases.map((alias) => (
                          <span
                            key={alias}
                            className="rounded-full bg-[#F0FDFA] px-2 py-0.5 text-[10px] font-semibold text-[#0F766E]"
                          >
                            {alias}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Baris aksi kartu harga */}
                <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[#E5E7E2] pt-2.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openEditModal(item)}
                    className="press-feedback inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-xs font-semibold text-[#111827] hover:border-[#0F766E]/40"
                  >
                    <Edit3 className="h-3.5 w-3.5 text-[#0F766E]" />
                    <span>Edit</span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleToggleActive(item)}
                    className={`press-feedback inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border px-3 text-xs font-semibold ${isDraft
                        ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]"
                        : "border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65] hover:text-[#111827]"
                      }`}
                  >
                    {isBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Power className="h-3.5 w-3.5" />
                    )}
                    <span>{isDraft ? "Aktifkan" : "Nonaktifkan"}</span>
                  </button>

                  {confirmDeleteId === item.id ? (
                    <div className="ml-auto flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(item)}
                        className="min-h-[40px] rounded-[10px] bg-[#B91C1C] px-3 text-xs font-bold text-[#FFFFFF]"
                      >
                        Hapus Permanen
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[40px] rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] px-2.5 text-xs font-semibold text-[#525B65]"
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmDeleteId(item.id)}
                      aria-label={`Hapus layanan ${item.name}`}
                      className="ml-auto flex h-10 w-10 items-center justify-center rounded-[10px] text-[#525B65] hover:bg-[#FEE2E2]/60 hover:text-[#B91C1C]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </motion.article>
            );
          })}
        </StaggerList>
      )}

      {/* Modal Tambah / Edit Layanan (data-lenis-prevent + AnimatePresence spring) */}
      <AnimatePresence>
        {modalOpen && (
          <motion.div
            key="price-editor-modal"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={OVERLAY_TRANSITION}
            className="fixed inset-0 z-50 flex items-end justify-center bg-[#111827]/55 p-0 sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label={editingItem ? `Edit ${editingItem.name}` : "Tambah Layanan Baru"}
            onClick={() => {
              if (!saving) setModalOpen(false);
            }}
          >
            <motion.div
              initial={{ opacity: 0, y: 26, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 18, scale: 0.98 }}
              transition={SPRING_SHEET}
              data-lenis-prevent
              className="max-h-[92dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[20px] border border-[#E5E7E2] bg-[#FFFFFF] p-4 pb-safe shadow-2xl sm:rounded-[16px] sm:p-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[#E5E7E2] sm:hidden" />

              <div className="flex items-center justify-between gap-2 border-b border-[#E5E7E2] pb-3">
                <h3 className="text-base font-bold text-[#111827]">
                  {editingItem ? "Edit Layanan" : "Tambah Layanan Baru"}
                </h3>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setModalOpen(false)}
                  aria-label="Tutup form layanan"
                  className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[#E5E7E2] text-[#525B65]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="mt-3 flex items-start gap-2 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/70 p-3 text-xs text-[#B91C1C]"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#111827]">
                    Nama Layanan <span className="text-[#BE123C]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="Masukkan nama layanan"
                    className="min-h-[46px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-sm text-[#111827]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#111827]">
                      Kategori
                    </label>
                    <select
                      value={form.category}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, category: e.target.value as ServiceCategory }))
                      }
                      className="min-h-[46px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-sm text-[#111827]"
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {CATEGORY_LABEL[cat]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#111827]">Satuan</label>
                    <select
                      value={form.unit}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, unit: e.target.value as ServiceUnit }))
                      }
                      className="min-h-[46px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-sm text-[#111827]"
                    >
                      {UNITS.map((u) => (
                        <option key={u} value={u}>
                          {UNIT_LABEL[u]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Jenis Harga: Tetap vs Rentang */}
                <div>
                  <p className="mb-1 block text-xs font-semibold text-[#111827]">Tipe Harga</p>
                  <div className="glassy-tab-track grid grid-cols-2 gap-1 rounded-full p-1">
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, pricing_type: "fixed" }))}
                      className={`press-feedback min-h-[40px] cursor-pointer rounded-full text-xs font-semibold transition-all duration-200 ${
                        form.pricing_type === "fixed"
                          ? "glassy-tab-active-teal text-[#0F766E]"
                          : "text-[#525B65] hover:text-[#111827]"
                      }`}
                    >
                      Harga Tetap
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, pricing_type: "range" }))}
                      className={`press-feedback min-h-[40px] cursor-pointer rounded-full text-xs font-semibold transition-all duration-200 ${
                        form.pricing_type === "range"
                          ? "glassy-tab-active-teal text-[#0F766E]"
                          : "text-[#525B65] hover:text-[#111827]"
                      }`}
                    >
                      Harga Rentang
                    </button>
                  </div>
                </div>

                {form.pricing_type === "fixed" ? (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#111827]">
                      Tarif per {UNIT_LABEL[form.unit]} (Rp)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={form.price_text}
                      onChange={(e) => setForm((f) => ({ ...f, price_text: e.target.value }))}
                      placeholder="Nominal tarif (Rp)"
                      className="num-tabular min-h-[46px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-sm text-[#111827]"
                    />
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[#111827]">
                          Harga Min (Rp)
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={form.min_price_text}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, min_price_text: e.target.value }))
                          }
                          placeholder="Tarif minimum (Rp)"
                          className="num-tabular min-h-[46px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-sm text-[#111827]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[#111827]">
                          Harga Maks (Rp)
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={form.max_price_text}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, max_price_text: e.target.value }))
                          }
                          placeholder="Tarif maksimum (Rp)"
                          className="num-tabular min-h-[46px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-sm text-[#111827]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[#111827]">
                        Pilihan Cepat 1-Tap{" "}
                        <span className="font-normal text-[#525B65]">(pisahkan koma)</span>
                      </label>
                      <input
                        type="text"
                        value={form.quick_prices_text}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, quick_prices_text: e.target.value }))
                        }
                        placeholder="Pisahkan angka nominal dengan koma"
                        className="num-tabular min-h-[46px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-sm text-[#111827]"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#111827]">
                    Singkatan / Sebutan Harian{" "}
                    <span className="font-normal text-[#525B65]">(pisahkan koma)</span>
                  </label>
                  <input
                    type="text"
                    value={form.aliases_text}
                    onChange={(e) => setForm((f) => ({ ...f, aliases_text: e.target.value }))}
                    placeholder="Pisahkan singkatan atau kata kunci dengan koma"
                    className="min-h-[46px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-sm text-[#111827]"
                  />
                </div>

                <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-[12px] border border-[#E5E7E2] bg-[#F7F8F6] px-3.5 py-2">
                  <div>
                    <p className="text-xs font-bold text-[#111827]">Aktifkan Layanan</p>
                    <p className="text-[11px] text-[#525B65]">
                      Layanan aktif langsung dikenali saat mencatat suara &amp; nota
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={form.is_active}
                    onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))}
                    className="h-5 w-5 accent-[#0F766E]"
                  />
                </label>

                <button
                  type="submit"
                  disabled={saving}
                  className="press-feedback flex min-h-[54px] w-full items-center justify-center gap-2 rounded-[12px] bg-[#0F766E] px-4 text-sm font-bold text-[#FFFFFF] hover:bg-[#115E59] disabled:opacity-60"
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{editingItem ? "Simpan Perubahan" : "Simpan Layanan"}</span>
                </button>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
