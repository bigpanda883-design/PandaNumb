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

async function probe(path, opts = {}) {
  const started = Date.now();
  try {
    const r = await fetch(base + path, {
      ...opts,
      headers: {
        "X-Api-Key": key,
        "Content-Type": "application/json",
        ...(opts.headers || {}),
      },
    });
    const text = await r.text();
    console.log(
      `\n=== ${opts.method || "GET"} ${path} -> ${r.status} (${Date.now() - started}ms)`,
    );
    console.log(text.slice(0, 3000));
  } catch (e) {
    console.log(`\n=== ${opts.method || "GET"} ${path} -> ERROR ${e.message}`);
  }
}

await probe("/accounts/services");
await probe("/telegram/categories");
await probe("/accounts/orders");
await probe("/telegram/orders");
