"use client";

import type { Transaction } from "@/lib/types";

interface CacheEntry<T> {
  data: T;
  updatedAt: number;
}

/**
 * Cache runtime ringan per-toko (stale-while-revalidate) murni dari respon API nyata.
 * Tujuan: perpindahan antar-tab (`Catat` <-> `Tunggakan` <-> `Laporan`) & perpindahan filter
 * langsung menampilkan data terakhir yang sah tanpa kedipan skeleton, sambil tetap menyegarkan
 * data terbaru di latar belakang. Selalu dibersihkan saat logout agar multi-tenant tetap terisolasi.
 */
const viewCache = new Map<string, CacheEntry<unknown>>();
const MAX_CACHE_ENTRIES = 60;

function makeKey(shopId: string, key: string): string {
  return `${shopId}::${key}`;
}

export function getCachedView<T>(shopId: string | null | undefined, key: string): T | null {
  if (!shopId) return null;
  const entry = viewCache.get(makeKey(shopId, key));
  if (!entry) return null;
  return entry.data as T;
}

export function setCachedView<T>(shopId: string | null | undefined, key: string, data: T): void {
  if (!shopId) return;
  const fullKey = makeKey(shopId, key);
  if (viewCache.has(fullKey)) {
    viewCache.delete(fullKey);
  }
  viewCache.set(fullKey, { data, updatedAt: Date.now() });
  if (viewCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = viewCache.keys().next().value;
    if (oldestKey) {
      viewCache.delete(oldestKey);
    }
  }
}

export function patchTransactionInViewCache(
  shopId: string | null | undefined,
  updated: Transaction,
): void {
  if (!shopId) return;
  const prefix = `${shopId}::`;
  for (const [fullKey, entry] of viewCache.entries()) {
    if (!fullKey.startsWith(prefix)) continue;
    const data = entry.data;
    if (
      data &&
      typeof data === "object" &&
      "items" in data &&
      Array.isArray((data as { items: unknown }).items)
    ) {
      const container = data as { items: Transaction[]; hasMore?: boolean };
      let changed = false;
      const nextItems = container.items.map((item) => {
        if (item && typeof item === "object" && item.id === updated.id) {
          changed = true;
          return updated;
        }
        return item;
      });
      if (changed) {
        viewCache.set(fullKey, {
          data: { ...container, items: nextItems },
          updatedAt: Date.now(),
        });
      }
    }
  }
}

export function clearShopViewCache(shopId?: string | null): void {
  if (!shopId) {
    viewCache.clear();
    return;
  }
  const prefix = `${shopId}::`;
  for (const fullKey of Array.from(viewCache.keys())) {
    if (fullKey.startsWith(prefix)) {
      viewCache.delete(fullKey);
    }
  }
}

