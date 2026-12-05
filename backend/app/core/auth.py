"""JWT authentication, pooled RLS-preserving Supabase clients, and bounded short-TTL caches."""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import threading
import time
from dataclasses import dataclass
from typing import Any

import httpx
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from supabase import Client, create_client
from supabase.lib.client_options import SyncClientOptions
from supabase_auth.errors import AuthApiError, AuthRetryableError

from app.core.config import Settings, get_settings

logger = logging.getLogger(__name__)

_bearer_scheme = HTTPBearer(auto_error=False)

_AUTH_HTTP_TIMEOUT = httpx.Timeout(12.0, connect=5.0)
_AUTH_HTTP_LIMITS = httpx.Limits(max_connections=20, max_keepalive_connections=10)
_POSTGREST_TIMEOUT_SECONDS = 15
_STORAGE_TIMEOUT_SECONDS = 20

_AUTH_CACHE_TTL_SECONDS = 45.0
_AUTH_CACHE_MAX_ENTRIES = 64
_JWT_EXPIRY_SAFETY_MARGIN_SECONDS = 10.0

_SHOP_CACHE_TTL_SECONDS = 60.0
_SHOP_CACHE_MAX_ENTRIES = 128

_cache_lock = threading.Lock()
_shared_auth_clients: dict[tuple[str, str], Client] = {}
_auth_context_cache: dict[str, tuple[float, AuthenticatedContext]] = {}
_auth_inflight_locks: dict[str, threading.Lock] = {}
_shop_cache: dict[tuple[str, str], tuple[float, dict[str, Any]]] = {}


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
            detail="Layanan sedang belum siap digunakan saat ini. Silakan coba beberapa saat lagi.",
        )


def _extract_jwt_exp(token: str) -> float | None:
    """Read `exp` claim from an ALREADY-VERIFIED JWT solely to clamp short cache TTL."""
    parts = token.split(".")
    if len(parts) != 3:
        return None
    try:
        padded = parts[1] + ("=" * ((4 - len(parts[1]) % 4) % 4))
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        exp = payload.get("exp")
        if isinstance(exp, (int, float)) and exp > 0:
            return float(exp)
    except Exception:
        return None
    return None


def _is_transient_auth_error(exc: Exception) -> bool:
    """Return True when Supabase Auth failed due to network/timeout/5xx rather than an invalid JWT."""
    if isinstance(exc, (AuthRetryableError, httpx.HTTPError, TimeoutError, OSError)):
        return True
    if isinstance(exc, AuthApiError):
        err_status = getattr(exc, "status", 0) or 0
        if err_status >= 500 or err_status == 429:
            return True
    return False


def _get_shared_auth_client(settings: Settings) -> Client:
    """Return a pooled stateless GoTrue client for JWT verification (never stores user session)."""
    _require_supabase_config(settings)
    key = (settings.supabase_url.strip(), settings.supabase_publishable_key.strip())
    with _cache_lock:
        existing = _shared_auth_clients.get(key)
        if existing is not None:
            return existing

        pooled_http = httpx.Client(
            timeout=_AUTH_HTTP_TIMEOUT,
            limits=_AUTH_HTTP_LIMITS,
            http2=True,
            follow_redirects=True,
        )
        client = create_client(
            key[0],
            key[1],
            options=SyncClientOptions(
                auto_refresh_token=False,
                persist_session=False,
                flow_type="pkce",
                postgrest_client_timeout=_POSTGREST_TIMEOUT_SECONDS,
                storage_client_timeout=_STORAGE_TIMEOUT_SECONDS,
                httpx_client=pooled_http,
            ),
        )
        _shared_auth_clients[key] = client
        return client


def create_anon_supabase_client(settings: Settings | None = None) -> Client:
    """Create a fresh stateless Supabase client using ONLY the publishable key (never service_role)."""
    cfg = settings or get_settings()
    _require_supabase_config(cfg)
    options = SyncClientOptions(
        auto_refresh_token=False,
        persist_session=False,
        flow_type="pkce",
        postgrest_client_timeout=_POSTGREST_TIMEOUT_SECONDS,
        storage_client_timeout=_STORAGE_TIMEOUT_SECONDS,
    )
    return create_client(cfg.supabase_url, cfg.supabase_publishable_key, options=options)


def create_user_supabase_client(access_token: str, settings: Settings | None = None) -> Client:
    """Create an RLS-scoped Supabase client carrying a single user's Bearer JWT.

    Forwards Authorization to both PostgREST and Storage so PostgreSQL RLS
    remains 100% active on every query and storage object operation.
    """
    cfg = settings or get_settings()
    _require_supabase_config(cfg)
    options = SyncClientOptions(
        auto_refresh_token=False,
        persist_session=False,
        headers={"Authorization": f"Bearer {access_token}"},
        postgrest_client_timeout=_POSTGREST_TIMEOUT_SECONDS,
        storage_client_timeout=_STORAGE_TIMEOUT_SECONDS,
    )
    return create_client(cfg.supabase_url, cfg.supabase_publishable_key, options=options)


def invalidate_shop_cache(user_id: str | None = None) -> None:
    """Invalidate cached shop profile (called immediately after shop onboarding/update)."""
    with _cache_lock:
        if user_id is None:
            _shop_cache.clear()
            return
        stale = [k for k in _shop_cache if k[1] == user_id]
        for k in stale:
            _shop_cache.pop(k, None)


def clear_auth_caches() -> None:
    """Clear all in-memory auth/shop caches (useful for tests)."""
    with _cache_lock:
        _auth_context_cache.clear()
        _auth_inflight_locks.clear()
        _shop_cache.clear()


def _prune_auth_cache_locked(now_mono: float) -> None:
    expired = [k for k, (exp, _) in _auth_context_cache.items() if exp <= now_mono]
    for k in expired:
        _auth_context_cache.pop(k, None)
        _auth_inflight_locks.pop(k, None)

    while len(_auth_context_cache) >= _AUTH_CACHE_MAX_ENTRIES:
        oldest_key = min(_auth_context_cache.items(), key=lambda item: item[1][0])[0]
        _auth_context_cache.pop(oldest_key, None)
        _auth_inflight_locks.pop(oldest_key, None)


def _prune_shop_cache_locked(now_mono: float) -> None:
    expired = [k for k, (exp, _) in _shop_cache.items() if exp <= now_mono]
    for k in expired:
        _shop_cache.pop(k, None)

    while len(_shop_cache) >= _SHOP_CACHE_MAX_ENTRIES:
        oldest_key = min(_shop_cache.items(), key=lambda item: item[1][0])[0]
        _shop_cache.pop(oldest_key, None)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedContext:
    """Verify Authorization: Bearer <token> via supabase.auth.get_user(token) with short-TTL singleflight cache."""
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesi masuk Anda belum aktif. Silakan masuk terlebih dahulu.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token = credentials.credentials.strip()
    cache_key = hashlib.sha256(f"{settings.supabase_url.strip()}:{token}".encode("utf-8")).hexdigest()

    now_mono = time.monotonic()
    with _cache_lock:
        cached = _auth_context_cache.get(cache_key)
        if cached is not None and cached[0] > now_mono:
            return cached[1]
        token_lock = _auth_inflight_locks.setdefault(cache_key, threading.Lock())

    # Singleflight per-token: parallel requests from the same user share a single get_user RTT.
    with token_lock:
        now_mono = time.monotonic()
        with _cache_lock:
            cached = _auth_context_cache.get(cache_key)
            if cached is not None and cached[0] > now_mono:
                return cached[1]

        auth_client = _get_shared_auth_client(settings)
        try:
            user_response = auth_client.auth.get_user(token)
        except Exception as exc:
            if _is_transient_auth_error(exc):
                logger.warning("Transient Supabase Auth error during get_user: %s", type(exc).__name__)
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Proses verifikasi akun sedang lambat. Silakan coba lagi sebentar.",
                ) from exc
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Sesi masuk Anda telah berakhir. Silakan masuk kembali.",
                headers={"WWW-Authenticate": "Bearer"},
            ) from exc

        user = getattr(user_response, "user", None)
        if user is None or not getattr(user, "id", None):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Sesi masuk Anda belum aktif. Silakan masuk kembali.",
                headers={"WWW-Authenticate": "Bearer"},
            )

        user_client = create_user_supabase_client(token, settings)
        ctx = AuthenticatedContext(
            user_id=str(user.id),
            email=getattr(user, "email", None),
            access_token=token,
            db=user_client,
        )

        # Clamp TTL strictly below JWT expiration so expired tokens are never served from cache.
        ttl = _AUTH_CACHE_TTL_SECONDS
        jwt_exp = _extract_jwt_exp(token)
        if jwt_exp is not None:
            remaining = jwt_exp - time.time() - _JWT_EXPIRY_SAFETY_MARGIN_SECONDS
            ttl = min(ttl, remaining)

        if ttl > 1.0:
            expires_at = time.monotonic() + ttl
            with _cache_lock:
                _prune_auth_cache_locked(time.monotonic())
                _auth_context_cache[cache_key] = (expires_at, ctx)

        return ctx


def get_current_shop(
    auth: AuthenticatedContext = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> ShopContext:
    """Resolve the authenticated user's single shop profile under RLS with bounded short-TTL cache."""
    shop_key = (settings.supabase_url.strip(), auth.user_id)
    now_mono = time.monotonic()
    with _cache_lock:
        cached_shop = _shop_cache.get(shop_key)
        if cached_shop is not None and cached_shop[0] > now_mono:
            return ShopContext(auth=auth, shop=dict(cached_shop[1]))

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
            detail="Gagal memuat profil toko. Silakan muat ulang halaman.",
        ) from exc

    rows = response.data or []
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Profil toko Anda belum dilengkapi. Silakan lengkapi nama usaha terlebih dahulu.",
        )

    shop_row = dict(rows[0])
    with _cache_lock:
        _prune_shop_cache_locked(time.monotonic())
        _shop_cache[shop_key] = (time.monotonic() + _SHOP_CACHE_TTL_SECONDS, shop_row)

    return ShopContext(auth=auth, shop=dict(shop_row))
