import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CatatResik — Pembukuan UMKM Laundry",
    short_name: "CatatResik",
    description:
      "Pembukuan cepat untuk UMKM laundry dari pesan suara dan foto nota, dengan tutup kas harian dan kirim nota WhatsApp.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#F7F8F6",
    theme_color: "#0F766E",
    lang: "id",
    categories: ["business", "finance", "productivity"],
    icons: [
      {
        src: "/icons/icon-192.png?v2",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-192.png?v2",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icons/icon-512.png?v2",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png?v2",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
