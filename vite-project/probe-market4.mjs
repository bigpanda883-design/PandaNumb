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
for (const p of [
  "/balance",
  "/account/balance",
  "/wallet",
  "/me",
  "/accounts/balance",
  "/orders",
  "/accounts/orders/0",
  "/telegram/orders/0",
]) {
  try {
    const r = await fetch(base + p, { headers: { "X-Api-Key": key } });
    console.log(`${p} -> ${r.status} ${(await r.text()).slice(0, 400)}`);
  } catch (e) {
    console.log(p, "ERR", e.message);
  }
}
for (const u of [
  "https://yankee-verify-api.onrender.com/",
  "https://yankee-verify-api.onrender.com/docs",
  "https://yankee-verify-api.onrender.com/api-docs",
]) {
  try {
    const r = await fetch(u);
    console.log(
      u,
      "->",
      r.status,
      (await r.text()).slice(0, 300).replace(/\n/g, " "),
    );
  } catch (e) {
    console.log(u, "ERR", e.message);
  }
}
