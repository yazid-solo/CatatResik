"""Idempotent multi-tenant shop onboarding with generic laundry price presets."""

from __future__ import annotations

from typing import Any

from supabase import Client

from app.schemas.shop import ShopResponse, ShopSetupResponse

# Preset standar generik untuk tenant UMKM laundry baru (TANPA kode lokal R1/R2 milik WF Express).
GENERIC_LAUNDRY_PRESET: tuple[dict[str, Any], ...] = (
    {
        "name": "Cuci Setrika Reguler",
        "category": "kiloan",
        "unit": "kg",
        "pricing_type": "fixed",
        "price_idr": 7000,
        "min_price_idr": None,
        "max_price_idr": None,
        "quick_prices": [],
        "aliases": ["cuci setrika reguler", "cuci setrika", "reguler", "biasa", "kiloan"],
        "is_active": True,
    },
    {
        "name": "Cuci Express",
        "category": "express",
        "unit": "kg",
        "pricing_type": "fixed",
        "price_idr": 12000,
        "min_price_idr": None,
        "max_price_idr": None,
        "quick_prices": [],
        "aliases": ["cuci express", "express", "kilat", "cepat", "1 hari"],
        "is_active": True,
    },
    {
        "name": "Selimut / Sprei",
        "category": "satuan",
        "unit": "pcs",
        "pricing_type": "range",
        "price_idr": None,
        "min_price_idr": 10000,
        "max_price_idr": 15000,
        "quick_prices": [10000, 12000, 15000],
        "aliases": ["selimut", "sprei", "seprei", "selimut sprei"],
        "is_active": True,
    },
    {
        "name": "Bed Cover",
        "category": "satuan",
        "unit": "pcs",
        "pricing_type": "range",
        "price_idr": None,
        "min_price_idr": 25000,
        "max_price_idr": 40000,
        "quick_prices": [25000, 30000, 35000, 40000],
        "aliases": ["bed cover", "bedcover", "bc"],
        "is_active": True,
    },
    {
        "name": "Jas / Satuan",
        "category": "satuan",
        "unit": "pcs",
        "pricing_type": "fixed",
        "price_idr": 20000,
        "min_price_idr": None,
        "max_price_idr": None,
        "quick_prices": [],
        "aliases": ["jas", "satuan", "blazer", "jaket"],
        "is_active": True,
    },
    {
        "name": "Antar-Jemput",
        "category": "antar_jemput",
        "unit": "trip",
        "pricing_type": "range",
        "price_idr": None,
        "min_price_idr": 0,
        "max_price_idr": 10000,
        "quick_prices": [0, 5000, 10000],
        "aliases": ["antar jemput", "antar", "jemput", "ongkir", "delivery"],
        "is_active": True,
    },
)


def setup_shop_for_user(
    *,
    db: Client,
    user_id: str,
    shop_name: str,
    wa_number: str | None = None,
) -> ShopSetupResponse:
    """Create a shop for the authenticated user (idempotent, 1 user = 1 shop) + seed generic prices."""
    existing_res = (
        db.table("shops")
        .select("id, user_id, shop_name, wa_number, created_at, updated_at")
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    existing_rows = existing_res.data or []

    created = False
    if existing_rows:
        shop_row = existing_rows[0]
    else:
        payload = {
            "user_id": user_id,
            "shop_name": shop_name.strip(),
            "wa_number": wa_number,
        }
        try:
            insert_res = db.table("shops").insert(payload).execute()
            inserted = insert_res.data or []
            if inserted:
                shop_row = inserted[0]
                created = True
            else:
                re_res = (
                    db.table("shops")
                    .select("id, user_id, shop_name, wa_number, created_at, updated_at")
                    .eq("user_id", user_id)
                    .limit(1)
                    .execute()
                )
                shop_row = re_res.data[0]
                created = True
        except Exception:
            # Handle race condition if two onboarding requests fired concurrently
            retry_res = (
                db.table("shops")
                .select("id, user_id, shop_name, wa_number, created_at, updated_at")
                .eq("user_id", user_id)
                .limit(1)
                .execute()
            )
            if not retry_res.data:
                raise
            shop_row = retry_res.data[0]
            created = False

    shop_id = str(shop_row["id"])

    # Seed generic preset ONLY if the shop currently has zero service_prices rows
    # (guarantees idempotency and never touches WF Express official catalog).
    existing_prices = (
        db.table("service_prices")
        .select("id")
        .eq("shop_id", shop_id)
        .limit(1)
        .execute()
    )

    seeded_count = 0
    if not (existing_prices.data or []):
        rows_to_insert = [{"shop_id": shop_id, **preset} for preset in GENERIC_LAUNDRY_PRESET]
        try:
            seed_res = db.table("service_prices").insert(rows_to_insert).execute()
            seeded_count = len(seed_res.data or rows_to_insert)
        except Exception as exc:
            err_text = str(exc).lower()
            if (
                "23505" in err_text
                or "duplicate key" in err_text
                or "service_prices_shop_name_key" in err_text
            ):
                # Concurrent setup request already seeded the preset rows for this shop.
                seeded_count = 0
            else:
                raise

    return ShopSetupResponse(
        shop=ShopResponse.model_validate(shop_row),
        created=created,
        preset_prices_seeded=seeded_count,
    )

