import { spawn } from "node:child_process";
import { createRequire } from "node:module";

import { listLanIpv4Entries } from "./lan-network.mjs";

const require = createRequire(import.meta.url);
const nextBin = require.resolve("next/dist/bin/next");
const extraArgs = process.argv.slice(2);

function readPort(args) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if ((arg === "-p" || arg === "--port") && args[i + 1]) {
      return args[i + 1];
    }
    if (arg.startsWith("--port=")) {
      return arg.slice("--port=".length);
    }
  }
  return process.env.PORT || "3000";
}

function hasHostFlag(args) {
  return args.some((arg) => arg === "-H" || arg === "--hostname" || arg.startsWith("--hostname="));
}

function hasPortFlag(args) {
  return args.some((arg) => arg === "-p" || arg === "--port" || arg.startsWith("--port="));
}

const port = readPort(extraArgs);
const lanEntries = listLanIpv4Entries();

console.log("");
console.log("CatatResik Dev Server (Wi-Fi / LAN):");
console.log(`  - Lokal (laptop ini) : http://localhost:${port}`);
if (lanEntries.length > 0) {
  for (const entry of lanEntries) {
    console.log(`  - Wi-Fi (bagikan)    : http://${entry.address}:${port} (${entry.name})`);
  }
} else {
  console.log(
    "  - Wi-Fi (bagikan)    : Belum ada IP LAN terdeteksi (sambungkan Wi-Fi/hotspot lalu jalankan ulang)",
  );
}
console.log(
  "  - Info API           : Pastikan Backend FastAPI aktif di port 8000 (/api/v1/* otomatis diteruskan)",
);
console.log("");

const nextArgs = ["dev"];
if (!hasHostFlag(extraArgs)) {
  nextArgs.push("-H", "0.0.0.0");
}
if (!hasPortFlag(extraArgs)) {
  nextArgs.push("-p", port);
}
nextArgs.push(...extraArgs);

const child = spawn(process.execPath, [nextBin, ...nextArgs], {
  stdio: "inherit",
  env: process.env,
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (!child.killed) {
      child.kill(signal);
    }
  });
}

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});

