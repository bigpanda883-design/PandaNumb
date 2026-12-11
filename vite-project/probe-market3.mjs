import fs from "node:fs";

const envText = fs.readFileSync(
  new URL("./.env.server", import.meta.url),
  "utf8",
);
const env = {};
for (const line of envText.split(/\r?\n/)) {
  const m = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
  if (m && !line.trim().startsWith("#")) env[m[1]] = m[2];
}
const key = env.YANKEE_VERIFY_API_KEY || env.YANKEE_API_KEY;
const base = "https://yankee-verify-api.onrender.com/api/v1";

const paths = [
  "/",
  "/health",
  "/services",
  "/accounts",
  "/accounts/categories",
  "/telegram",
  "/telegram/services",
  "/telegram/products",
  "/telegram/wholesale",
  "/open",
  "/products",
  "/wholesale",
  "/docs",
  "/openapi.json",
  "/docs.json",
];
for (const p of paths) {
  try {
    const r = await fetch(base + p, { headers: { "X-Api-Key": key } });
    const t = await r.text();
    console.log(`${p} -> ${r.status} ${t.slice(0, 300).replace(/\n/g, " ")}`);
  } catch (e) {
    console.log(`${p} -> ERR ${e.message}`);
  }
}
