"""Shop profile and 10-second multi-tenant onboarding endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from app.core.auth import (
    AuthenticatedContext,
    ShopContext,
    get_current_shop,
    get_current_user,
    invalidate_shop_cache,
)
from app.schemas.shop import ShopResponse, ShopSetupRequest, ShopSetupResponse
from app.services.onboarding_service import setup_shop_for_user

router = APIRouter(prefix="/api/v1/shops", tags=["Shops & Onboarding"])


@router.post(
    "/setup",
    response_model=ShopSetupResponse,
    summary="Setup toko baru (idempotent, 1 akun = 1 toko) + preset tarif generik laundry",
)
def setup_shop(
    payload: ShopSetupRequest,
    auth: AuthenticatedContext = Depends(get_current_user),
) -> ShopSetupResponse:
    """Create the authenticated user's shop and seed generic laundry prices if none exist."""
    try:
        result = setup_shop_for_user(
            db=auth.db,
            user_id=auth.user_id,
            shop_name=payload.shop_name,
            wa_number=payload.wa_number,
        )
        invalidate_shop_cache(auth.user_id)
        return result
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal menyimpan profil toko dan preset daftar harga.",
        ) from exc


@router.get(
    "/me",
    response_model=ShopResponse,
    summary="Ambil profil toko milik pengguna yang sedang login",
)
def get_my_shop(shop_ctx: ShopContext = Depends(get_current_shop)) -> ShopResponse:
    """Return the authenticated user's shop profile."""
    return ShopResponse.model_validate(shop_ctx.shop)

