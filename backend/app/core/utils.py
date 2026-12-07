"""Shared DRY utilities for timezone, WhatsApp numbers, receipt codes, and uploads."""

from __future__ import annotations

import re
from datetime import date, datetime, timezone
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

WIB = ZoneInfo("Asia/Jakarta")

MAX_UPLOAD_BYTES = 4 * 1024 * 1024  # 4 MB (Vercel 4.5 MB cap & Supabase bucket limit)
MAX_IDR_AMOUNT = 100_000_000  # Rp100 juta upper bound (prevents 32-bit PG int overflow & prompt absurdity)
MAX_ITEM_QTY = 10_000.0
MAX_ITEMS_PER_TRANSACTION = 50
MAX_AUDIT_JSON_BYTES = 32_768  # 32 KB cap on raw_ai_json audit payloads
RECEIPTS_BUCKET = "receipts"
SIGNED_URL_EXPIRES_IN_SECONDS = 300  # 5 minutes

ALLOWED_IMAGE_MIME_TYPES: frozenset[str] = frozenset(
    {
        "image/jpeg",
        "image/png",
        "image/webp",
    }
)

ALLOWED_AUDIO_MIME_TYPES: frozenset[str] = frozenset(
    {
        "audio/webm",
        "audio/mp4",
        "audio/m4a",
        "audio/x-m4a",
        "audio/mpeg",
        "audio/mp3",
        "audio/ogg",
        "audio/wav",
        "audio/x-wav",
        "audio/aac",
        "audio/flac",
    }
)

IMAGE_EXTENSION_BY_MIME: dict[str, str] = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}

_RECEIPT_SEQ_PATTERN = re.compile(r"^#?CR-(\d+)$", re.IGNORECASE)
_EMAIL_PATTERN = re.compile(r"^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$")


def now_utc() -> datetime:
    """Return timezone-aware current UTC datetime."""
    return datetime.now(timezone.utc)


def now_wib() -> datetime:
    """Return timezone-aware current Asia/Jakarta (WIB) datetime."""
    return datetime.now(WIB)


def today_wib() -> date:
    """Return current date in Asia/Jakarta (WIB)."""
    return now_wib().date()


def normalize_mime_type(content_type: str | None) -> str:
    """Strip codec/charset parameters (e.g. 'audio/webm;codecs=opus' -> 'audio/webm')."""
    if not content_type:
        return ""
    mime = content_type.split(";", 1)[0].strip().lower()
    if mime == "image/jpg":
        return "image/jpeg"
    if mime == "audio/x-m4a":
        return "audio/mp4"
    if mime == "audio/mp3":
        return "audio/mpeg"
    if mime == "audio/x-wav":
        return "audio/wav"
    return mime


def sanitize_wa_number(raw: str | None) -> str | None:
    """Normalize Indonesian WhatsApp numbers into international '628...' format.

    Returns None for blank inputs. Raises ValueError if non-blank input cannot form
    a valid phone number (9-15 digits after normalization).
    """
    if raw is None:
        return None
    stripped = raw.strip()
    if not stripped:
        return None

    digits = re.sub(r"\D+", "", stripped)
    if not digits:
        raise ValueError(
            "Nomor WhatsApp tidak valid. Gunakan format Indonesia (0812... atau 62812...)."
        )

    if digits.startswith("0"):
        digits = f"62{digits[1:]}"
    elif digits.startswith("8"):
        digits = f"62{digits}"

    if len(digits) < 9 or len(digits) > 15:
        raise ValueError(
            "Nomor WhatsApp tidak valid. Gunakan format Indonesia (0812... atau 62812...)."
        )

    return digits


def normalize_receipt_code(code: str) -> str:
    """Ensure receipt_code always carries exactly one leading '#'."""
    cleaned = code.strip().lstrip("#").strip()
    if not cleaned:
        raise ValueError("Kode nota tidak boleh kosong.")
    return f"#{cleaned}"


def parse_receipt_sequence(receipt_code: str) -> int | None:
    """Extract numeric suffix from '#CR-001' -> 1, or None if custom format."""
    match = _RECEIPT_SEQ_PATTERN.match(receipt_code.strip())
    if not match:
        return None
    return int(match.group(1))


def format_receipt_code(sequence: int) -> str:
    """Format positive integer sequence into '#CR-001'."""
    if sequence < 1:
        raise ValueError("Nomor urut nota harus >= 1.")
    return f"#CR-{sequence:03d}"


def build_storage_object_path(shop_id: str, transaction_id: str, kind: str, mime_type: str) -> str:
    """Build strict 1-level private storage path '{shop_id}/{tx_id}_{kind}.{ext}'."""
    if kind not in {"receipt", "payment"}:
        raise ValueError("Jenis bukti foto tidak sesuai.")
    normalized_mime = normalize_mime_type(mime_type)
    ext = IMAGE_EXTENSION_BY_MIME.get(normalized_mime)
    if not ext:
        raise ValueError("Format foto harus JPG atau PNG.")
    return f"{shop_id}/{transaction_id}_{kind}.{ext}"


def validate_email_address(raw: str) -> str:
    """Validate and normalize email address (trimmed lowercase)."""
    cleaned = raw.strip().lower()
    if not cleaned or len(cleaned) > 254 or not _EMAIL_PATTERN.match(cleaned):
        raise ValueError("Format alamat email tidak valid.")
    return cleaned


def validate_oauth_redirect_url(redirect_to: str | None, allowed_origins: list[str]) -> str:
    """Ensure OAuth redirect_to belongs strictly to ALLOWED_ORIGINS (anti open-redirect)."""
    normalized_origins = {origin.rstrip("/").lower() for origin in allowed_origins if origin.strip()}
    if not normalized_origins:
        raise ValueError("Layanan masuk dengan Google sedang belum tersedia saat ini.")

    if redirect_to is None or not redirect_to.strip():
        default_origin = allowed_origins[0].rstrip("/")
        return f"{default_origin}/auth/callback"

    candidate = redirect_to.strip()
    if re.search(r"[\x00-\x1f\x7f\\]", candidate):
        raise ValueError("Tautan tujuan masuk tidak valid.")
    parsed = urlparse(candidate)
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.netloc
        or parsed.username is not None
        or parsed.password is not None
    ):
        raise ValueError("Tautan tujuan masuk tidak valid.")

    candidate_origin = f"{parsed.scheme}://{parsed.netloc}".lower()
    if candidate_origin not in normalized_origins:
        raise ValueError("Tautan tujuan masuk tidak diizinkan.")

    return candidate


def verify_media_magic_bytes(data: bytes, normalized_mime: str) -> bool:
    """Verify binary magic-byte header matches declared image/audio MIME (anti MIME spoofing)."""
    if len(data) < 12:
        return False

    if normalized_mime == "image/jpeg":
        return data[:3] == b"\xff\xd8\xff"
    if normalized_mime == "image/png":
        return data[:8] == b"\x89PNG\r\n\x1a\n"
    if normalized_mime == "image/webp":
        return data[:4] == b"RIFF" and data[8:12] == b"WEBP"

    if normalized_mime == "audio/webm":
        return data[:4] == b"\x1a\x45\xdf\xa3"
    if normalized_mime == "audio/ogg":
        return data[:4] == b"OggS"
    if normalized_mime == "audio/wav":
        return data[:4] == b"RIFF" and data[8:12] == b"WAVE"
    if normalized_mime == "audio/flac":
        return data[:4] == b"fLaC"
    if normalized_mime in ("audio/mp4", "audio/m4a"):
        return data[4:8] == b"ftyp"
    if normalized_mime == "audio/mpeg":
        return data[:3] == b"ID3" or (data[0] == 0xFF and (data[1] & 0xE0) == 0xE0)
    if normalized_mime == "audio/aac":
        return (data[0] == 0xFF and (data[1] & 0xF6) == 0xF0) or data[4:8] == b"ftyp"

    return False


def sanitize_untrusted_prompt_text(text: str | None, max_length: int = 300) -> str:
    """Strip control characters/newlines and neutralize delimiter tags before prompt framing."""
    if not text:
        return ""
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", " ", text)
    cleaned = cleaned.replace("<", "(").replace(">", ")")
    cleaned = " ".join(cleaned.split())
    return cleaned[:max_length]


def escape_postgrest_like(value: str) -> str:
    """Escape SQL LIKE wildcard characters (%, _, \\) before PostgREST ilike queries."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")

