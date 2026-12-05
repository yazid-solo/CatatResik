"""JWT authentication and RLS-preserving Supabase client dependency."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from supabase import Client, create_client
from supabase.lib.client_options import SyncClientOptions

from app.core.config import Settings, get_settings

_bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class AuthenticatedContext:
    """Verified user identity plus an RLS-scoped Supabase client carrying their JWT."""

    user_id: str
    email: str | None
    access_token: str
    db: Client


@dataclass(frozen=True)
class ShopContext:
    """Authenticated user together with their single multi-tenant shop profile."""

    auth: AuthenticatedContext
    shop: dict[str, Any]

    @property
    def shop_id(self) -> str:
        return str(self.shop["id"])

    @property
    def shop_name(self) -> str:
        return str(self.shop["shop_name"])

    @property
    def db(self) -> Client:
        return self.auth.db


def _require_supabase_config(settings: Settings) -> None:
    if not settings.is_supabase_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Konfigurasi Supabase belum lengkap pada server.",
        )


def create_anon_supabase_client(settings: Settings | None = None) -> Client:
    """Create a stateless Supabase client using ONLY the publishable key (never service_role)."""
    cfg = settings or get_settings()
    _require_supabase_config(cfg)
    options = SyncClientOptions(
        auto_refresh_token=False,
        persist_session=False,
        flow_type="pkce",
    )
    return create_client(cfg.supabase_url, cfg.supabase_publishable_key, options=options)


def create_user_supabase_client(access_token: str, settings: Settings | None = None) -> Client:
    """Create a per-request Supabase client carrying the user's Bearer JWT.

    Forwards Authorization to both PostgREST and Storage so PostgreSQL RLS
    remains 100% active on every query and storage object operation.
    """
    cfg = settings or get_settings()
    _require_supabase_config(cfg)
    options = SyncClientOptions(
        auto_refresh_token=False,
        persist_session=False,
        headers={"Authorization": f"Bearer {access_token}"},
    )
    return create_client(cfg.supabase_url, cfg.supabase_publishable_key, options=options)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedContext:
    """Verify Authorization: Bearer <token> via supabase.auth.get_user(token)."""
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Header Authorization: Bearer <token> wajib disertakan.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token = credentials.credentials.strip()
    anon_client = create_anon_supabase_client(settings)

    try:
        user_response = anon_client.auth.get_user(token)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token sesi tidak valid atau sudah kedaluwarsa. Silakan masuk kembali.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    user = getattr(user_response, "user", None)
    if user is None or not getattr(user, "id", None):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Pengguna tidak terautentikasi.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user_client = create_user_supabase_client(token, settings)
    return AuthenticatedContext(
        user_id=str(user.id),
        email=getattr(user, "email", None),
        access_token=token,
        db=user_client,
    )


def get_current_shop(
    auth: AuthenticatedContext = Depends(get_current_user),
) -> ShopContext:
    """Resolve the authenticated user's single shop profile under RLS."""
    try:
        response = (
            auth.db.table("shops")
            .select("id, user_id, shop_name, wa_number, created_at, updated_at")
            .eq("user_id", auth.user_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memuat profil toko dari database.",
        ) from exc

    rows = response.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Profil toko belum dibuat. Panggil POST /api/v1/shops/setup terlebih dahulu.",
        )

    return ShopContext(auth=auth, shop=rows[0])

