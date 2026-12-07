"""Pydantic v2 schemas for authentication, shop onboarding, service prices, and reports."""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.core.utils import MAX_IDR_AMOUNT, sanitize_wa_number, validate_email_address

ServiceCategory = Literal["kiloan", "satuan", "express", "antar_jemput", "lainnya"]
ServiceUnit = Literal["kg", "pcs", "trip"]
PricingType = Literal["fixed", "range"]
ReportPeriod = Literal["daily", "weekly", "monthly", "all"]


class ShopResponse(BaseModel):
    """Multi-tenant laundry shop profile."""

    id: str
    user_id: str
    shop_name: str
    wa_number: str | None = None
    created_at: datetime
    updated_at: datetime | None = None


class ShopSetupRequest(BaseModel):
    """Payload for idempotent shop onboarding (10-second setup)."""

    shop_name: str = Field(..., min_length=1, max_length=120)
    wa_number: str | None = Field(default=None, max_length=32)

    @field_validator("shop_name")
    @classmethod
    def _clean_shop_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Nama usaha laundry tidak boleh kosong.")
        return cleaned

    @field_validator("wa_number")
    @classmethod
    def _clean_wa(cls, value: str | None) -> str | None:
        return sanitize_wa_number(value)


class ShopSetupResponse(BaseModel):
    """Result of idempotent shop creation + generic laundry price preset seeding."""

    shop: ShopResponse
    created: bool
    preset_prices_seeded: int = Field(ge=0)


class AuthSessionResponse(BaseModel):
    """Authenticated Supabase session payload shared by Email login, Google OAuth, and Refresh."""

    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int | None = None
    expires_at: int | None = None
    user_id: str
    email: str
    shop: ShopResponse | None = None
    needs_onboarding: bool = False


class EmailRegisterRequest(BaseModel):
    """3-field email & password registration payload (plus optional WhatsApp number)."""

    shop_name: str = Field(..., min_length=1, max_length=120)
    email: str = Field(..., max_length=254)
    password: str = Field(..., min_length=6, max_length=128)
    wa_number: str | None = Field(default=None, max_length=32)

    @field_validator("shop_name")
    @classmethod
    def _clean_shop_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Nama usaha laundry tidak boleh kosong.")
        return cleaned

    @field_validator("email")
    @classmethod
    def _clean_email(cls, value: str) -> str:
        return validate_email_address(value)

    @field_validator("password")
    @classmethod
    def _validate_password_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Kata sandi tidak boleh hanya spasi.")
        return value

    @field_validator("wa_number")
    @classmethod
    def _clean_wa(cls, value: str | None) -> str | None:
        return sanitize_wa_number(value)


class EmailRegisterResponse(BaseModel):
    """Result of email registration (auto-seeds generic shop prices when session is immediate)."""

    user_id: str
    email: str
    email_confirmation_required: bool = False
    needs_onboarding: bool = False
    access_token: str | None = None
    refresh_token: str | None = None
    token_type: str = "bearer"
    expires_in: int | None = None
    expires_at: int | None = None
    shop: ShopResponse | None = None
    preset_prices_seeded: int = Field(default=0, ge=0)
    message: str


class EmailLoginRequest(BaseModel):
    """Email & password sign-in payload."""

    email: str = Field(..., max_length=254)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def _clean_email(cls, value: str) -> str:
        return validate_email_address(value)

    @field_validator("password")
    @classmethod
    def _validate_password_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Kata sandi tidak boleh hanya spasi.")
        return value


class GoogleOAuthUrlRequest(BaseModel):
    """Optional redirect_to target (must match ALLOWED_ORIGINS) for Google OAuth PKCE flow."""

    redirect_to: str | None = Field(
        default=None,
        max_length=500,
        description="URL callback frontend (default: <ALLOWED_ORIGINS[0]>/auth/callback)",
    )


class GoogleOAuthUrlResponse(BaseModel):
    """PKCE Google OAuth authorization URL + verifier to store until /auth/callback returns."""

    provider: Literal["google"] = "google"
    url: str
    code_verifier: str
    redirect_to: str


class GoogleOAuthExchangeRequest(BaseModel):
    """Exchange OAuth callback `code` + PKCE `code_verifier` for a verified Supabase JWT session."""

    auth_code: str = Field(..., min_length=1, max_length=512)
    code_verifier: str = Field(..., min_length=20, max_length=512)
    redirect_to: str | None = Field(default=None, max_length=500)


class RefreshTokenRequest(BaseModel):
    """Refresh an expired access token using a Supabase refresh_token."""

    refresh_token: str = Field(..., min_length=1, max_length=512)


class AuthMeResponse(BaseModel):
    """Authenticated user status and onboarding readiness check."""

    user_id: str
    email: str | None = None
    shop: ShopResponse | None = None
    needs_onboarding: bool = False


class ServicePriceBase(BaseModel):
    """Canonical laundry service price contract matching public.service_prices constraints."""

    name: str = Field(..., min_length=1, max_length=100)
    category: ServiceCategory
    unit: ServiceUnit
    pricing_type: PricingType = "fixed"
    price_idr: int | None = Field(default=None, ge=0, le=MAX_IDR_AMOUNT)
    min_price_idr: int | None = Field(default=None, ge=0, le=MAX_IDR_AMOUNT)
    max_price_idr: int | None = Field(default=None, ge=0, le=MAX_IDR_AMOUNT)
    quick_prices: list[int] = Field(default_factory=list, max_length=12)
    aliases: list[str] = Field(default_factory=list, max_length=25)
    is_active: bool = True

    @field_validator("name")
    @classmethod
    def _clean_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Nama layanan tidak boleh kosong.")
        return cleaned

    @field_validator("quick_prices")
    @classmethod
    def _validate_quick_prices(cls, value: list[int]) -> list[int]:
        cleaned: list[int] = []
        seen: set[int] = set()
        for price in value:
            if price < 0 or price > MAX_IDR_AMOUNT:
                raise ValueError("Nominal pilihan cepat berada di luar batas wajar.")
            if price not in seen:
                seen.add(price)
                cleaned.append(price)
        return sorted(cleaned)

    @field_validator("aliases")
    @classmethod
    def _normalize_aliases(cls, value: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw in value:
            alias = raw.strip().lower()
            if alias and alias not in seen:
                seen.add(alias)
                cleaned.append(alias)
        return cleaned

    @model_validator(mode="after")
    def _validate_pricing_constraints(self) -> "ServicePriceBase":
        if (self.min_price_idr is None) != (self.max_price_idr is None):
            raise ValueError("Harga minimum dan maksimum harus diisi keduanya atau dikosongkan keduanya.")

        if (
            self.min_price_idr is not None
            and self.max_price_idr is not None
            and self.max_price_idr < self.min_price_idr
        ):
            raise ValueError("Harga maksimum harus lebih besar atau sama dengan harga minimum.")

        if self.pricing_type == "fixed":
            if self.is_active and self.price_idr is None:
                raise ValueError("Layanan aktif bertipe Harga Tetap wajib memiliki nominal tarif.")
            self.min_price_idr = None
            self.max_price_idr = None
            self.quick_prices = []
        else:
            if self.is_active and (self.min_price_idr is None or self.max_price_idr is None):
                raise ValueError(
                    "Layanan aktif bertipe Harga Rentang wajib memiliki harga minimum dan maksimum."
                )
            self.price_idr = None

        return self


class ServicePriceCreate(ServicePriceBase):
    """Request payload for creating a new service price entry."""


class ServicePriceUpdate(BaseModel):
    """Partial update payload for PUT /api/v1/prices/{price_id}."""

    name: str | None = Field(default=None, min_length=1, max_length=100)
    category: ServiceCategory | None = None
    unit: ServiceUnit | None = None
    pricing_type: PricingType | None = None
    price_idr: int | None = Field(default=None, ge=0, le=MAX_IDR_AMOUNT)
    min_price_idr: int | None = Field(default=None, ge=0, le=MAX_IDR_AMOUNT)
    max_price_idr: int | None = Field(default=None, ge=0, le=MAX_IDR_AMOUNT)
    quick_prices: list[int] | None = Field(default=None, max_length=12)
    aliases: list[str] | None = Field(default=None, max_length=25)
    is_active: bool | None = None


class ServicePriceResponse(ServicePriceBase):
    """Persisted service price row returned by the API."""

    id: str
    shop_id: str
    created_at: datetime


class DailyCashflowPoint(BaseModel):
    """Single day row from public.v_daily_cashflow (cash basis, Asia/Jakarta)."""

    cash_date: date
    tanggal_wib: date
    masuk_tunai: int = 0
    masuk_non_tunai: int = 0
    keluar_tunai: int = 0
    keluar_non_tunai: int = 0
    total_pengeluaran: int = 0
    saldo_laci_tunai: int = 0
    laba_bersih_kas: int = 0


class ReportSummaryResponse(BaseModel):
    """Daily, weekly, monthly, or all-time Tutup Kas reconciliation summary + active receivables snapshot."""

    period: ReportPeriod
    start_date: date
    end_date: date
    timezone: str = "Asia/Jakarta"
    masuk_tunai: int = 0
    masuk_non_tunai: int = 0
    total_pemasukan_lunas: int = 0
    keluar_tunai: int = 0
    keluar_non_tunai: int = 0
    total_pengeluaran: int = 0
    saldo_laci_tunai: int = 0
    laba_bersih_kas: int = 0
    total_piutang_aktif: int = 0
    unpaid_count: int = 0
    daily_breakdown: list[DailyCashflowPoint] = Field(default_factory=list)

