import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { isSupabaseConfigured, publicEnv, resolveRequestOrigin } from "@/lib/env";

const PUBLIC_PATHS = ["/login", "/auth/callback"];
const SESSION_VERIFY_TIMEOUT_MS = 5_000;

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function hasSupabaseAuthCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some((cookie) => cookie.name.startsWith("sb-") && cookie.name.includes("auth-token"));
}

function buildRedirectUrl(request: NextRequest, pathname: string, nextParam?: string): URL {
  const target = new URL(pathname, resolveRequestOrigin(request));
  if (nextParam && nextParam !== "/") {
    target.searchParams.set("next", nextParam);
  }
  return target;
}

/**
 * Menyegarkan sesi Supabase SSR pada setiap permintaan halaman dan melindungi
 * rute privat agar pengunjung belum login langsung diarahkan ke `/login`,
 * dengan fast-path tanpa network call bila cookie sesi kosong serta batas waktu
 * 5 detik agar navigasi tidak pernah menggantung saat koneksi lambat.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const pathname = request.nextUrl.pathname;
  const publicRoute = isPublicPath(pathname);

  if (!isSupabaseConfigured()) {
    if (!publicRoute) {
      return NextResponse.redirect(buildRedirectUrl(request, "/login"));
    }
    return NextResponse.next({ request });
  }

  // Fast-path: tanpa cookie sesi Supabase, hindari round-trip jaringan yang pasti null.
  if (!hasSupabaseAuthCookie(request)) {
    if (!publicRoute) {
      return NextResponse.redirect(buildRedirectUrl(request, "/login", pathname));
    }
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    publicEnv.supabaseUrl,
    publicEnv.supabasePublishableKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll().map(({ name, value }) => ({ name, value }));
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
          Object.entries(headers).forEach(([key, value]) =>
            supabaseResponse.headers.set(key, value),
          );
        },
      },
    },
  );

  // Verifikasi sesi dengan timeout tegas 5 detik agar SSR/navigasi tidak pernah hang.
  let user: unknown = null;
  let timedOutOrErrored = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  try {
    const result = await Promise.race([
      supabase.auth.getUser().then((res) => ({ kind: "ok" as const, res })),
      new Promise<{ kind: "timeout" }>((resolve) => {
        timerId = setTimeout(() => resolve({ kind: "timeout" }), SESSION_VERIFY_TIMEOUT_MS);
      }),
    ]);

    if (result.kind === "timeout") {
      timedOutOrErrored = true;
    } else {
      user = result.res.data.user;
    }
  } catch {
    timedOutOrErrored = true;
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }

  // Jika Supabase Auth timeout sementara padahal cookie sesi ada, lanjutkan ke halaman
  // agar client-side DashboardProvider dapat memverifikasi ulang dengan tombol muat ulang.
  if (timedOutOrErrored) {
    return supabaseResponse;
  }

  const redirectWithCookies = (url: URL): NextResponse => {
    const redirectResponse = NextResponse.redirect(url);
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      redirectResponse.cookies.set(cookie);
    });
    return redirectResponse;
  };

  if (!user && !publicRoute) {
    return redirectWithCookies(buildRedirectUrl(request, "/login", pathname));
  }

  if (user && pathname === "/login") {
    return redirectWithCookies(buildRedirectUrl(request, "/"));
  }

  return supabaseResponse;
}
