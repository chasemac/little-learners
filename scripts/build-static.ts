// Package only the offline public assets. Never expose source tooling, tests,
// the optional Deno classroom service, or repository metadata.
import fs from "node:fs";
import path from "node:path";
import { parsePrecache, ROOT } from "./lib.ts";

const out = path.join(ROOT, "dist");
const files = [
  ...new Set([
    ...parsePrecache().filter((file) => file !== "./"),
    "service-worker.js",
    "LICENSE",
    "shared/fonts/OFL.txt",
  ]),
];
fs.rmSync(out, { recursive: true, force: true });
for (const file of files) {
  if (
    path.isAbsolute(file) || file.split("/").includes("..") ||
    !fs.statSync(path.join(ROOT, file)).isFile()
  ) {
    throw new Error("Invalid public asset: " + file);
  }
  const target = path.join(out, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(ROOT, file), target);
}
fs.writeFileSync(
  path.join(out, "_headers"),
  "/*\n  X-Robots-Tag: noindex, nofollow\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n/service-worker.js\n  Cache-Control: no-cache\n",
);
console.log("Prepared " + files.length + " public assets (local-only).");
