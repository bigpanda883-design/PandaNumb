import { writeFileSync } from "node:fs";

const BASE = "http://127.0.0.1:8787";
const out = [];

async function get(path) {
  const res = await fetch(`${BASE}${path}`);
  const text = await res.text();
  return { status: res.status, text };
}

async function show(label, path) {
  const { status, text } = await get(path);
  let body = text;
  try {
    const json = JSON.parse(text);
    // Trim to the useful part
    if (json.vouchers) {
      body = JSON.stringify({
        status,
        country: json.countrySlug,
        service: json.serviceId || json.service,
        providerLive: json.providerLive,
        providerPool: json.providerPool,
        selected: json.selected && {
          variantId: json.selected.variantId,
          stock: json.selected.stock,
          sellingPrice: json.selected.sellingPrice,
          providerCost: json.selected.providerCost,
        },
        vouchers: (json.vouchers || []).map((v) => ({
          id: v.variantId,
          stock: v.stock,
          price: v.sellingPrice,
          cost: v.providerCost,
          sellable: v.sellable,
          priority: v.priority,
          reason: v.unavailableReason,
        })),
      });
    } else if (json.countries) {
      body = JSON.stringify({
        status,
        count: json.countries.length,
        us: json.countries
          .filter((c) => c.providerId === "US")
          .map((c) => ({
            slug: c.countrySlug,
            name: c.countryName,
            server: c.server,
            providerLive: c.providerLive,
            selected: c.selected && {
              variantId: c.selected.variantId,
              stock: c.selected.stock,
              price: c.selected.sellingPrice,
            },
            vouchers: c.vouchers.map((v) => ({
              id: v.variantId,
              stock: v.stock,
              price: v.sellingPrice,
              sellable: v.sellable,
            })),
          })),
        first3: json.countries.slice(0, 3).map((c) => ({
          slug: c.countrySlug,
          name: c.countryName,
          selected: c.selected?.variantId,
          price: c.selected?.sellingPrice,
          stock: c.selected?.stock,
        })),
      });
    } else {
      body = JSON.stringify(json).slice(0, 1500);
    }
  } catch {
    body = text.slice(0, 600);
  }
  out.push(`== ${label}\n${body}\n`);
}

await show(
  "offer US facebook",
  "/api/inventory/offer?countrySlug=usa&serviceId=facebook",
);
await show(
  "offer US telegram (request 28)",
  "/api/inventory/offer?countrySlug=usa&serviceId=telegram&variantId=virtual28",
);
await show(
  "offer US telegram (default)",
  "/api/inventory/offer?countrySlug=usa&serviceId=telegram",
);
await show(
  "offer US whatsapp (request 51 - must not auto)",
  "/api/inventory/offer?countrySlug=usa&serviceId=whatsapp&variantId=virtual51",
);
await show("service facebook (all)", "/api/inventory/service/facebook");
await show("service telegram (all)", "/api/inventory/service/telegram");

writeFileSync("live-inventory.txt", out.join("\n"), "utf8");
console.log("done");
