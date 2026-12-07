"""Multi-tenant service price catalog CRUD (fixed, range, quick_prices, aliases, drafts)."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import ValidationError

from app.core.auth import ShopContext, get_current_shop
from app.routers.ai import invalidate_catalog_cache
from app.schemas.shop import (
    ServicePriceBase,
    ServicePriceCreate,
    ServicePriceResponse,
    ServicePriceUpdate,
)

router = APIRouter(prefix="/api/v1/prices", tags=["Service Prices"])

_PRICE_COLUMNS = (
    "id, shop_id, name, category, unit, pricing_type, price_idr, "
    "min_price_idr, max_price_idr, quick_prices, aliases, is_active, created_at"
)


def _is_unique_violation(exc: Exception) -> bool:
    text = str(exc).lower()
    return "23505" in text or "service_prices_shop_name_key" in text or "duplicate key" in text


@router.get(
    "",
    response_model=list[ServicePriceResponse],
    summary="Ambil daftar harga layanan toko (dukung ?include_inactive=true untuk layanan draft)",
)
def list_prices(
    include_inactive: bool = Query(
        default=False,
        description="Set true di Tab 3 Daftar Harga agar layanan draft (misal Antar-Jemput) ikut tampil",
    ),
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> list[ServicePriceResponse]:
    """List service prices for the authenticated shop under RLS."""
    try:
        query = (
            shop_ctx.db.table("service_prices")
            .select(_PRICE_COLUMNS)
            .eq("shop_id", shop_ctx.shop_id)
        )
        if not include_inactive:
            query = query.eq("is_active", True)

        res = query.order("is_active", desc=True).order("created_at", desc=False).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal mengambil daftar harga layanan.",
        ) from exc

    return [ServicePriceResponse.model_validate(row) for row in (res.data or [])]


@router.post(
    "",
    response_model=ServicePriceResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Tambah layanan baru ke katalog harga toko",
)
def create_price(
    payload: ServicePriceCreate,
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> ServicePriceResponse:
    """Create a fixed or range service price owned by the authenticated shop."""
    insert_data = {
        "shop_id": shop_ctx.shop_id,
        **payload.model_dump(),
    }

    try:
        res = shop_ctx.db.table("service_prices").insert(insert_data).execute()
    except Exception as exc:
        if _is_unique_violation(exc):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Layanan dengan nama '{payload.name}' sudah ada di daftar harga toko.",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal menyimpan layanan baru ke daftar harga.",
        ) from exc

    if not (res.data or []):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal menyimpan layanan baru. Silakan coba lagi.",
        )

    invalidate_catalog_cache(shop_ctx.shop_id)
    return ServicePriceResponse.model_validate(res.data[0])


@router.put(
    "/{price_id}",
    response_model=ServicePriceResponse,
    summary="Perbarui tarif, rentang harga, status aktif/draft, atau aliases layanan",
)
def update_price(
    price_id: UUID,
    payload: ServicePriceUpdate,
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> ServicePriceResponse:
    """Update an existing service price while enforcing all DB fixed/range/active constraints."""
    pid = str(price_id)
    try:
        existing_res = (
            shop_ctx.db.table("service_prices")
            .select(_PRICE_COLUMNS)
            .eq("id", pid)
            .eq("shop_id", shop_ctx.shop_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memuat layanan yang akan diperbarui.",
        ) from exc

    if not (existing_res.data or []):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Layanan tidak ditemukan.",
        )

    existing = existing_res.data[0]
    updates = payload.model_dump(exclude_unset=True)
    merged_candidate = {
        "name": existing["name"],
        "category": existing["category"],
        "unit": existing["unit"],
        "pricing_type": existing["pricing_type"],
        "price_idr": existing.get("price_idr"),
        "min_price_idr": existing.get("min_price_idr"),
        "max_price_idr": existing.get("max_price_idr"),
        "quick_prices": existing.get("quick_prices") or [],
        "aliases": existing.get("aliases") or [],
        "is_active": existing.get("is_active", True),
        **updates,
    }

    try:
        validated = ServicePriceBase.model_validate(merged_candidate)
    except ValidationError as exc:
        first_err = exc.errors()[0]
        first_type = str(first_err.get("type") or "")
        first_msg = str(first_err.get("msg") or "").strip()
        if first_type == "value_error" and first_msg:
            if first_msg.lower().startswith("value error,"):
                first_msg = first_msg.split(",", 1)[1].strip()
            detail = first_msg or "Data tarif layanan tidak valid."
        else:
            detail = "Data tarif layanan tidak valid. Mohon periksa batas nominal dan jumlah isian."
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=detail,
        ) from exc

    try:
        updated_res = (
            shop_ctx.db.table("service_prices")
            .update(validated.model_dump())
            .eq("id", pid)
            .eq("shop_id", shop_ctx.shop_id)
            .execute()
        )
    except Exception as exc:
        if _is_unique_violation(exc):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Layanan dengan nama '{validated.name}' sudah digunakan di katalog toko.",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memperbarui daftar harga layanan.",
        ) from exc

    if not (updated_res.data or []):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Layanan tidak ditemukan.",
        )

    invalidate_catalog_cache(shop_ctx.shop_id)
    return ServicePriceResponse.model_validate(updated_res.data[0])


@router.delete(
    "/{price_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Hapus layanan dari katalog harga toko",
)
def delete_price(
    price_id: UUID,
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> Response:
    """Delete a service price belonging to the authenticated shop."""
    pid = str(price_id)
    try:
        res = (
            shop_ctx.db.table("service_prices")
            .delete()
            .eq("id", pid)
            .eq("shop_id", shop_ctx.shop_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal menghapus layanan dari daftar harga.",
        ) from exc

    if not (res.data or []):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Layanan tidak ditemukan.",
        )

    invalidate_catalog_cache(shop_ctx.shop_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)

