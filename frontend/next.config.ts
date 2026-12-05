import type { NextConfig } from "next";

import { getLocalDevOrigins } from "./scripts/lan-network.mjs";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Mikrofon & kamera hanya untuk origin aplikasi ini sendiri (rekam suara & foto nota).
  { key: "Permissions-Policy", value: "microphone=(self), camera=(self), geolocation=()" },
  // Blokir clickjacking, pembajakan <base>, plugin <object>/<embed>, dan form exfiltration.
  {
    key: "Content-Security-Policy",
    value: "base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
  },
];

/**
 * Saat pengembangan lokal dengan Backend di localhost/127.0.0.1, teruskan
 * `/api/v1/*` melalui Next.js agar perangkat lain di Wi-Fi yang sama cukup
 * membuka 1 URL Frontend (`http://<IP_WIFI>:3000`) tanpa mengubah `.env`.
 */
function resolveLocalApiProxyOrigin(): string | null {
  const raw = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (host !== "localhost" && host !== "127.0.0.1" && host !== "::1" && host !== "[::1]") {
      return null;
    }
    const port = parsed.port ? `:${parsed.port}` : "";
    return `${parsed.protocol}//127.0.0.1${port}`;
  } catch {
    return null;
  }
}

const isDev = process.env.NODE_ENV !== "production";
const localApiProxyOrigin = isDev ? resolveLocalApiProxyOrigin() : null;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  agentRules: false,
  ...(isDev ? { allowedDevOrigins: getLocalDevOrigins() } : {}),
  experimental: {
    agentUpgrade: false,
    ...(localApiProxyOrigin ? { proxyTimeout: 60_000 } : {}),
  },
  async rewrites() {
    if (!localApiProxyOrigin) return [];
    return [
      {
        source: "/api/v1/:path*",
        destination: `${localApiProxyOrigin}/api/v1/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
