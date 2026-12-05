import type { NextRequest } from "next/server";

import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Jalankan proxy pada seluruh rute halaman kecuali rewrite `/api/v1/*` lokal,
     * aset statis Next.js, ikon PWA, manifest, dan file gambar/favicon publik.
     */
    "/((?!api/v1/|_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|icons/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
