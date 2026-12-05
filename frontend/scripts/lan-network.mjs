import os from "node:os";

const PRIVATE_IPV4_PATTERNS = [
  /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/,
  /^192\.168\.\d{1,3}\.\d{1,3}$/,
  /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/,
];

const PREFERRED_INTERFACE_PATTERN = /(wi-?fi|wlan|wireless|en0|eth|ethernet)/i;
const VIRTUAL_INTERFACE_PATTERN =
  /(vethernet|wsl|docker|virtual|vbox|vmware|hyper-v|tailscale|zerotier|loopback)/i;

export function isPrivateLanIpv4(address) {
  return address === "127.0.0.1" || PRIVATE_IPV4_PATTERNS.some((pattern) => pattern.test(address));
}

function scoreInterface(name) {
  if (VIRTUAL_INTERFACE_PATTERN.test(name)) return 2;
  if (PREFERRED_INTERFACE_PATTERN.test(name)) return 0;
  return 1;
}

/**
 * Daftar alamat IPv4 LAN privat milik perangkat host, diurutkan agar Wi-Fi/Ethernet
 * tampil lebih dulu dibanding adapter virtual.
 */
export function listLanIpv4Entries() {
  const results = [];
  const seen = new Set();
  try {
    const interfaces = os.networkInterfaces();
    for (const [name, entries] of Object.entries(interfaces)) {
      if (!entries) continue;
      for (const entry of entries) {
        if (
          entry.family === "IPv4" &&
          !entry.internal &&
          isPrivateLanIpv4(entry.address) &&
          !seen.has(entry.address)
        ) {
          seen.add(entry.address);
          results.push({ name, address: entry.address });
        }
      }
    }
  } catch {
    // Abaikan jika OS membatasi enumerasi interface jaringan.
  }

  return results.sort((a, b) => scoreInterface(a.name) - scoreInterface(b.name));
}

/** Daftar hostname LAN privat untuk `allowedDevOrigins` di Next.js 16 (tanpa wildcard). */
export function getLocalDevOrigins() {
  return ["127.0.0.1", ...listLanIpv4Entries().map((entry) => entry.address)];
}

