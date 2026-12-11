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

const r = await fetch(base + "/accounts/services", {
  headers: { "X-Api-Key": key },
});
const data = await r.json();
const services = data.services || [];
console.log("services:", services.length);
console.log("keys:", Object.keys(data));
const groups = {};
for (const s of services) {
  const g = s.display_group || s.group || "?";
  groups[g] = (groups[g] || 0) + 1;
}
console.log(groups);
console.log(
  JSON.stringify(
    services.map((s) => ({
      s: s.service,
      n: s.name.slice(0, 60),
      g: s.display_group,
      p: s.price_ngn,
      min: s.min,
      max: s.max,
      stock: s.stock,
      oos: s.out_of_stock,
    })),
    null,
    1,
  ),
);
const t = await fetch(base + "/telegram/categories", {
  headers: { "X-Api-Key": key },
});
const td = await t.json();
console.log("\nTELEGRAM:", JSON.stringify(td, null, 1));
