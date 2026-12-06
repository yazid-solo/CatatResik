import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import type { ReactNode } from "react";

import { SmoothScrollProvider } from "@/components/SmoothScrollProvider";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plus-jakarta",
  display: "swap",
});

const ICON_VERSION = "v2";

function resolveMetadataBase(): URL {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "") ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
    "https://catatresik.vercel.app";
  const cleaned = raw.trim().replace(/^["']|["']$/g, "");
  try {
    return new URL(cleaned.startsWith("http") ? cleaned : `https://${cleaned}`);
  } catch {
    return new URL("https://catatresik.vercel.app");
  }
}

const APP_TITLE = "CatatResik — Buku Kas UMKM Laundry";
const APP_DESCRIPTION =
  "Pembukuan kas laundry cepat dari rekaman suara dan foto nota dengan tutup kas harian dan nota WhatsApp.";

export const metadata: Metadata = {
  metadataBase: resolveMetadataBase(),
  title: {
    default: APP_TITLE,
    template: "%s · CatatResik",
  },
  description: APP_DESCRIPTION,
  applicationName: "CatatResik",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: `/icons/catatresik-logo.svg?${ICON_VERSION}`, type: "image/svg+xml" },
      { url: `/favicon.ico?${ICON_VERSION}`, sizes: "any" },
      { url: `/icons/icon-192.png?${ICON_VERSION}`, sizes: "192x192", type: "image/png" },
      { url: `/icons/icon-512.png?${ICON_VERSION}`, sizes: "512x512", type: "image/png" },
    ],
    shortcut: [{ url: `/favicon.ico?${ICON_VERSION}` }],
    apple: [{ url: `/icons/apple-touch-icon.png?${ICON_VERSION}`, sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    type: "website",
    locale: "id_ID",
    siteName: "CatatResik",
    title: APP_TITLE,
    description: APP_DESCRIPTION,
    images: [
      {
        url: `/icons/og-image.png?${ICON_VERSION}`,
        width: 1200,
        height: 630,
        alt: "CatatResik — Buku Kas Digital UMKM Laundry",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: APP_TITLE,
    description: APP_DESCRIPTION,
    images: [`/icons/og-image.png?${ICON_VERSION}`],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "CatatResik",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0F766E",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" className={plusJakartaSans.variable}>
      <body className="min-h-dvh bg-[#F7F8F6] text-[#111827] font-sans antialiased selection:bg-[#F0FDFA] selection:text-[#0F766E]">
        <SmoothScrollProvider>{children}</SmoothScrollProvider>
      </body>
    </html>
  );
}
