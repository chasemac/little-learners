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
  [
    "/*",
    "  X-Robots-Tag: noindex, nofollow",
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: no-referrer",
    "  Permissions-Policy: camera=(), microphone=(), geolocation=()",
    // Prevent Cloudflare edge transformations, including automatic analytics injection.
    "  Cache-Control: public, max-age=0, must-revalidate, no-transform",
    // Existing games use inline scripts/styles; block external assets and connections.
    "  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; worker-src 'self'",
    "/service-worker.js",
    "  Cache-Control: no-cache, no-transform",
    "",
  ].join("\n"),
);
console.log("Prepared " + files.length + " public assets (local-only).");
