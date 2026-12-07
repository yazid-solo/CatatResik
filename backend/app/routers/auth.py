"""Authentication endpoints: Google OAuth 2.0 (PKCE), Email/Password, Refresh & Me."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status

from app.core.auth import (
    AuthenticatedContext,
    create_anon_supabase_client,
    create_user_supabase_client,
    get_current_user,
    invalidate_shop_cache,
)
from app.core.config import Settings, get_settings
from app.core.rate_limit import enforce_auth_rate_limit
from app.core.utils import validate_oauth_redirect_url
from app.schemas.shop import (
    AuthMeResponse,
    AuthSessionResponse,
    EmailLoginRequest,
    EmailRegisterRequest,
    EmailRegisterResponse,
    GoogleOAuthExchangeRequest,
    GoogleOAuthUrlRequest,
    GoogleOAuthUrlResponse,
    RefreshTokenRequest,
    ShopResponse,
)
from app.services.onboarding_service import setup_shop_for_user

router = APIRouter(prefix="/api/v1/auth", tags=["Authentication"])


def _fetch_shop_for_token(
    *,
    access_token: str,
    user_id: str,
    settings: Settings,
) -> ShopResponse | None:
    try:
        user_db = create_user_supabase_client(access_token, settings)
        shop_res = (
            user_db.table("shops")
            .select("id, user_id, shop_name, wa_number, created_at, updated_at")
            .eq("user_id", user_id)
            .limit(1)
            .execute()
        )
        if shop_res.data:
            return ShopResponse.model_validate(shop_res.data[0])
    except Exception:
        return None
    return None


def _build_session_response(
    *,
    auth_response: Any,
    settings: Settings,
    fallback_email: str = "",
) -> AuthSessionResponse:
    session = getattr(auth_response, "session", None)
    user = getattr(auth_response, "user", None)
    if session is None or user is None or not getattr(session, "access_token", None):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Gagal masuk ke akun Anda. Silakan coba kembali.",
        )

    access_token = str(session.access_token)
    refresh_token = str(getattr(session, "refresh_token", "") or "")
    user_id = str(user.id)
    email = str(getattr(user, "email", None) or fallback_email)
    shop_obj = _fetch_shop_for_token(
        access_token=access_token,
        user_id=user_id,
        settings=settings,
    )

    return AuthSessionResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        token_type="bearer",
        expires_in=getattr(session, "expires_in", None),
        expires_at=getattr(session, "expires_at", None),
        user_id=user_id,
        email=email,
        shop=shop_obj,
        needs_onboarding=shop_obj is None,
    )


@router.post(
    "/register",
    response_model=EmailRegisterResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(enforce_auth_rate_limit)],
    summary="Daftar akun baru pakai Email & Sandi + otomatis buat toko & preset harga generik",
)
def register_with_email(
    payload: EmailRegisterRequest,
    settings: Settings = Depends(get_settings),
) -> EmailRegisterResponse:
    """Register a new laundry owner with email/password via Supabase Auth.

    When Supabase 'Confirm Email' is disabled, this endpoint immediately creates
    the user's shop and seeds generic laundry prices under RLS.
    """
    anon_client = create_anon_supabase_client(settings)
    try:
        auth_response = anon_client.auth.sign_up(
            {
                "email": payload.email,
                "password": payload.password,
                "options": {
                    "data": {
                        "shop_name": payload.shop_name,
                    }
                },
            }
        )
    except Exception as exc:
        err_text = str(exc).lower()
        if "already registered" in err_text or "user already exists" in err_text:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Email ini sudah terdaftar. Silakan masuk menggunakan akun tersebut.",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Pendaftaran gagal. Periksa format email dan kata sandi (minimal 6 karakter).",
        ) from exc

    user = getattr(auth_response, "user", None)
    session = getattr(auth_response, "session", None)
    if user is None or not getattr(user, "id", None):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Pendaftaran belum berhasil. Pastikan email belum pernah terdaftar lalu coba lagi.",
        )

    user_id = str(user.id)
    email = str(getattr(user, "email", None) or payload.email)

    if session is None or not getattr(session, "access_token", None):
        return EmailRegisterResponse(
            user_id=user_id,
            email=email,
            email_confirmation_required=True,
            needs_onboarding=True,
            message=(
                "Akun berhasil dibuat. Periksa kotak masuk email Anda untuk konfirmasi sebelum masuk."
            ),
        )

    access_token = str(session.access_token)
    refresh_token = str(getattr(session, "refresh_token", "") or "")
    user_db = create_user_supabase_client(access_token, settings)

    try:
        setup_res = setup_shop_for_user(
            db=user_db,
            user_id=user_id,
            shop_name=payload.shop_name,
            wa_number=payload.wa_number,
        )
        invalidate_shop_cache(user_id)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Akun berhasil dibuat, namun profil toko belum tersimpan. Silakan masuk untuk melengkapi profil toko Anda.",
        ) from exc

    return EmailRegisterResponse(
        user_id=user_id,
        email=email,
        email_confirmation_required=False,
        needs_onboarding=False,
        access_token=access_token,
        refresh_token=refresh_token,
        token_type="bearer",
        expires_in=getattr(session, "expires_in", None),
        expires_at=getattr(session, "expires_at", None),
        shop=setup_res.shop,
        preset_prices_seeded=setup_res.preset_prices_seeded,
        message="Pendaftaran berhasil. Profil toko dan daftar harga awal siap digunakan.",
    )


@router.post(
    "/login",
    response_model=AuthSessionResponse,
    dependencies=[Depends(enforce_auth_rate_limit)],
    summary="Masuk menggunakan Email & Sandi (Supabase Auth)",
)
def login_with_email(
    payload: EmailLoginRequest,
    settings: Settings = Depends(get_settings),
) -> AuthSessionResponse:
    """Authenticate an existing laundry owner using email and password."""
    anon_client = create_anon_supabase_client(settings)
    try:
        auth_response = anon_client.auth.sign_in_with_password(
            {
                "email": payload.email,
                "password": payload.password,
            }
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email atau kata sandi salah.",
        ) from exc

    return _build_session_response(
        auth_response=auth_response,
        settings=settings,
        fallback_email=payload.email,
    )


@router.post(
    "/google/url",
    response_model=GoogleOAuthUrlResponse,
    dependencies=[Depends(enforce_auth_rate_limit)],
    summary="Buat URL Login / Registrasi Google OAuth 2.0 (PKCE) via Supabase Auth",
)
def create_google_oauth_url(
    payload: GoogleOAuthUrlRequest | None = None,
    settings: Settings = Depends(get_settings),
) -> GoogleOAuthUrlResponse:
    """Generate a PKCE S256 Google OAuth authorization URL with strict ALLOWED_ORIGINS validation."""
    requested_redirect = payload.redirect_to if payload is not None else None
    try:
        redirect_to = validate_oauth_redirect_url(
            requested_redirect,
            settings.allowed_origins_list,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    anon_client = create_anon_supabase_client(settings)
    try:
        oauth_res = anon_client.auth.sign_in_with_oauth(
            {
                "provider": "google",
                "options": {
                    "redirect_to": redirect_to,
                    "query_params": {
                        "access_type": "offline",
                        "prompt": "select_account",
                    },
                },
            }
        )
        code_verifier = anon_client.auth._storage.get_item(
            f"{anon_client.auth._storage_key}-code-verifier"
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal membuka layanan masuk dengan Google. Silakan coba lagi.",
        ) from exc

    if not getattr(oauth_res, "url", None) or not code_verifier:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Layanan masuk dengan Google sedang terkendala. Silakan coba beberapa saat lagi.",
        )

    return GoogleOAuthUrlResponse(
        provider="google",
        url=str(oauth_res.url),
        code_verifier=str(code_verifier),
        redirect_to=redirect_to,
    )


@router.post(
    "/google/exchange",
    response_model=AuthSessionResponse,
    dependencies=[Depends(enforce_auth_rate_limit)],
    summary="Tukar kode callback Google OAuth (PKCE) menjadi sesi JWT Supabase",
)
def exchange_google_oauth_code(
    payload: GoogleOAuthExchangeRequest,
    settings: Settings = Depends(get_settings),
) -> AuthSessionResponse:
    """Exchange OAuth callback `auth_code` + PKCE `code_verifier` for a Supabase JWT session.

    Returns `needs_onboarding = true` for brand-new Google users so Frontend can route
    them to the 10-second onboarding screen (`POST /api/v1/shops/setup`).
    """
    redirect_to: str | None = None
    if payload.redirect_to is not None:
        try:
            redirect_to = validate_oauth_redirect_url(
                payload.redirect_to,
                settings.allowed_origins_list,
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc

    anon_client = create_anon_supabase_client(settings)
    exchange_params: dict[str, Any] = {
        "auth_code": payload.auth_code.strip(),
        "code_verifier": payload.code_verifier.strip(),
    }
    if redirect_to:
        exchange_params["redirect_to"] = redirect_to

    try:
        auth_response = anon_client.auth.exchange_code_for_session(exchange_params)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesi masuk Google telah berakhir. Silakan ulangi proses masuk dengan Google.",
        ) from exc

    return _build_session_response(
        auth_response=auth_response,
        settings=settings,
    )


@router.post(
    "/refresh",
    response_model=AuthSessionResponse,
    dependencies=[Depends(enforce_auth_rate_limit)],
    summary="Perpanjang sesi JWT menggunakan refresh_token Supabase",
)
def refresh_auth_session(
    payload: RefreshTokenRequest,
    settings: Settings = Depends(get_settings),
) -> AuthSessionResponse:
    """Refresh an expired access token via Supabase Auth."""
    anon_client = create_anon_supabase_client(settings)
    try:
        auth_response = anon_client.auth.refresh_session(payload.refresh_token.strip())
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesi masuk Anda telah berakhir. Silakan masuk kembali.",
        ) from exc

    return _build_session_response(
        auth_response=auth_response,
        settings=settings,
    )


@router.get(
    "/me",
    response_model=AuthMeResponse,
    dependencies=[Depends(enforce_auth_rate_limit)],
    summary="Cek sesi pengguna aktif, profil toko, dan status onboarding",
)
def get_authenticated_me(
    auth: AuthenticatedContext = Depends(get_current_user),
) -> AuthMeResponse:
    """Inspect current authenticated user and whether they still need 10-second shop onboarding."""
    shop_obj: ShopResponse | None = None
    try:
        shop_res = (
            auth.db.table("shops")
            .select("id, user_id, shop_name, wa_number, created_at, updated_at")
            .eq("user_id", auth.user_id)
            .limit(1)
            .execute()
        )
        if shop_res.data:
            shop_obj = ShopResponse.model_validate(shop_res.data[0])
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memuat informasi akun toko. Silakan coba lagi.",
        ) from exc

    return AuthMeResponse(
        user_id=auth.user_id,
        email=auth.email,
        shop=shop_obj,
        needs_onboarding=shop_obj is None,
    )

