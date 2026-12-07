"""In-memory per-user sliding-window rate limiter for AI extraction endpoints."""

from __future__ import annotations

import math
import threading
import time
from collections import deque

from fastapi import HTTPException, Request, status

from app.core.config import get_settings


class SlidingWindowRateLimiter:
    """Thread-safe sliding-window rate limiter keyed by authenticated user ID or client IP."""

    def __init__(self, max_requests: int, window_seconds: int, max_buckets: int = 4096) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.max_buckets = max_buckets
        self._buckets: dict[str, deque[float]] = {}
        self._lock = threading.Lock()
        self._last_gc_at = time.monotonic()

    def check_and_record(self, key: str) -> tuple[bool, int]:
        """Record a hit if allowed.

        Returns:
            (allowed, retry_after_seconds)
        """
        now = time.monotonic()
        cutoff = now - self.window_seconds

        with self._lock:
            self._maybe_gc(now, cutoff)
            if key not in self._buckets and len(self._buckets) >= self.max_buckets:
                self._evict_overflow_locked(now, cutoff)
            bucket = self._buckets.setdefault(key, deque())
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= self.max_requests:
                oldest = bucket[0]
                retry_after = max(1, math.ceil((oldest + self.window_seconds) - now))
                return False, retry_after

            bucket.append(now)
            return True, 0

    def reset(self) -> None:
        """Clear all tracked rate-limit buckets (useful in tests)."""
        with self._lock:
            self._buckets.clear()

    def _maybe_gc(self, now: float, cutoff: float) -> None:
        if now - self._last_gc_at < self.window_seconds:
            return
        stale_keys = [
            bucket_key
            for bucket_key, timestamps in self._buckets.items()
            if not timestamps or timestamps[-1] <= cutoff
        ]
        for bucket_key in stale_keys:
            self._buckets.pop(bucket_key, None)
        self._last_gc_at = now

    def _evict_overflow_locked(self, now: float, cutoff: float) -> None:
        stale_keys = [
            bucket_key
            for bucket_key, timestamps in self._buckets.items()
            if not timestamps or timestamps[-1] <= cutoff
        ]
        for bucket_key in stale_keys:
            self._buckets.pop(bucket_key, None)
        while len(self._buckets) >= self.max_buckets:
            oldest_key = min(
                self._buckets.items(),
                key=lambda item: item[1][-1] if item[1] else 0.0,
            )[0]
            self._buckets.pop(oldest_key, None)
        self._last_gc_at = now


_ai_rate_limiter: SlidingWindowRateLimiter | None = None
_auth_rate_limiter: SlidingWindowRateLimiter | None = None


def get_ai_rate_limiter() -> SlidingWindowRateLimiter:
    """Return process-level rate limiter initialized from Settings."""
    global _ai_rate_limiter
    if _ai_rate_limiter is None:
        settings = get_settings()
        _ai_rate_limiter = SlidingWindowRateLimiter(
            max_requests=settings.ai_rate_limit_requests,
            window_seconds=settings.ai_rate_limit_window_seconds,
        )
    return _ai_rate_limiter


def get_auth_rate_limiter() -> SlidingWindowRateLimiter:
    """Return process-level per-IP rate limiter for public auth endpoints (anti brute-force)."""
    global _auth_rate_limiter
    if _auth_rate_limiter is None:
        _auth_rate_limiter = SlidingWindowRateLimiter(
            max_requests=60,
            window_seconds=60,
        )
    return _auth_rate_limiter


def extract_client_ip(request: Request) -> str:
    """Resolve client IP safely (prefer Vercel edge header, fallback to X-Forwarded-For or peer IP)."""
    for header_name in ("x-vercel-forwarded-for", "x-forwarded-for"):
        forwarded = request.headers.get(header_name)
        if forwarded:
            first_ip = forwarded.split(",", 1)[0].strip()
            if first_ip:
                cleaned = "".join(ch for ch in first_ip[:64] if 33 <= ord(ch) <= 126)
                if cleaned:
                    return cleaned
    if request.client and request.client.host:
        return request.client.host[:64]
    return "unknown"


def enforce_ai_rate_limit(user_id: str) -> None:
    """Raise HTTP 429 if the user exceeded AI extraction quota."""
    limiter = get_ai_rate_limiter()
    allowed, retry_after = limiter.check_and_record(user_id)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "Terlalu banyak pencatatan dalam waktu singkat. "
                f"Silakan coba lagi dalam {retry_after} detik."
            ),
            headers={"Retry-After": str(retry_after)},
        )


def enforce_auth_rate_limit(request: Request) -> None:
    """Raise HTTP 429 if the client IP exceeded public authentication rate limits."""
    limiter = get_auth_rate_limiter()
    ip_key = extract_client_ip(request)
    allowed, retry_after = limiter.check_and_record(ip_key)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "Terlalu banyak percobaan masuk. "
                f"Silakan tunggu {retry_after} detik lalu coba lagi."
            ),
            headers={"Retry-After": str(retry_after)},
        )

