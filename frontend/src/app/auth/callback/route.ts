import { NextResponse, type NextRequest } from "next/server";

import { isApiConfigured, isSupabaseConfigured, publicEnv, resolveRequestOrigin } from "@/lib/env";
import { sanitizeNextPath } from "@/lib/security";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { AuthMeResponse } from "@/lib/types";

/**
 * Handler callback Google OAuth 2.0 (PKCE) via Supabase Auth SSR.
 * Menukar `code` menjadi sesi cookie, lalu mengecek `GET /api/v1/auth/me`
 * agar pengguna Google baru langsung masuk ke Onboarding 10 Detik (`/onboarding`).
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const origin = resolveRequestOrigin(request);
  const code = searchParams.get("code");
  const oauthError = searchParams.get("error");
  const nextPath = sanitizeNextPath(searchParams.get("next"));

  if (oauthError) {
    return NextResponse.redirect(`${origin}/login?error=oauth_denied`, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  if (!code || !isSupabaseConfigured()) {
    return NextResponse.redirect(`${origin}/login?error=oauth_failed`, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data.session?.access_token) {
    return NextResponse.redirect(`${origin}/login?error=oauth_failed`, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  let destination = nextPath;

  if (isApiConfigured()) {
    try {
      const serverApiBase = publicEnv.apiBaseUrl.replace(
        /^http:\/\/localhost(?=[:/]|$)/i,
        "http://127.0.0.1",
      );
      const meRes = await fetch(`${serverApiBase}/api/v1/auth/me`, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${data.session.access_token}`,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (meRes.ok) {
        const me = (await meRes.json()) as AuthMeResponse;
        if (me.needs_onboarding) {
          destination = "/onboarding";
        }
      }
    } catch {
      // Jika pemeriksaan awal gagal, dashboard layout tetap memverifikasi /api/v1/auth/me.
    }
  }

  return NextResponse.redirect(`${origin}${destination}`, {
    headers: { "Cache-Control": "no-store" },
  });
}
