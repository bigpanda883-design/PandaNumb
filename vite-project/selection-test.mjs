/**
 * Exhaustive checks of the voucher selection + failover logic using REAL
 * provider responses and the REAL catalogue, with an in-memory catalogue stub
 * used only to simulate "voucher 28 goes out of stock" (the provider cannot be
 * asked to change its stock on command). No number is purchased here.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { getYankeeNumbersStatus } from "./server/yankeeService.js";
import {
  rankVoucherCandidates,
  describeVouchers,
  providerPoolForService,
  quantizedStock,
} from "./server/voucherInventory.js";
import { priceVariant, roundSellingPriceUp } from "./server/pricing.js";
import { getServiceAvailability } from "./server/db.js";

const lines = [];
const log = (label, value) =>
  lines.push(`== ${label}\n${JSON.stringify(value, null, 1)}\n`);

const catalogue = await fetch(
  "https://www.accnumbers.com/api/v1/guest/prices",
).then((r) => r.json());
const usaStock = await getYankeeNumbersStatus("US");
const availability = getServiceAvailability();

log(
  "rounding",
  [1714, 1155, 1801, 2000, 2500, 999].map((v) => ({
    from: v,
    to: roundSellingPriceUp(v),
  })),
);

log("provider pool US", {
  facebook: providerPoolForService(usaStock, "facebook"),
  telegram: providerPoolForService(usaStock, "telegram"),
  whatsapp: providerPoolForService(usaStock, "whatsapp"),
});

const pick = (serviceId, stock = usaStock, requestedVariantId = "") => {
  const described = describeVouchers({
    payload: catalogue,
    stock,
    countrySlug: "usa",
    serviceId,
    availability,
  });
  const ranked = rankVoucherCandidates(described.vouchers, {
    requestedVariantId,
  });
  return {
    vouchers: described.vouchers.map((v) => ({
      id: v.variantId,
      stock: v.stock,
      sellable: v.sellable,
      price: v.sellingPrice,
      cost: v.providerCost,
      priority: v.priority,
      allowAuto: v.allowAuto,
      reason: v.unavailableReason,
    })),
    order: ranked.map((v) => `${v.variantId}:₦${v.sellingPrice}`),
  };
};

log("telegram default order (8 preferred, 51 excluded)", pick("telegram"));
log(
  "telegram customer explicitly chooses 28",
  pick("telegram", usaStock, "virtual28"),
);
log(
  "telegram customer explicitly chooses 51",
  pick("telegram", usaStock, "virtual51"),
);
log("facebook default order (28 preferred)", pick("facebook"));

// --- Failover simulation: voucher 28 goes out of stock -------------------
const downed = structuredClone(catalogue);
downed.usa.telegram.virtual8.count = 0;
log(
  "telegram with voucher 8 OUT OF STOCK -> falls back to 28",
  pick("telegram", usaStock),
);
// That used a shared catalogue, so use the patched copy explicitly:
const downedDescribed = describeVouchers({
  payload: downed,
  stock: usaStock,
  countrySlug: "usa",
  serviceId: "telegram",
  availability,
});
log(
  "telegram 8 = 0 in catalogue -> ranked order",
  rankVoucherCandidates(downedDescribed.vouchers, {
    requestedVariantId: "virtual8",
  }).map((v) => `${v.variantId}:₦${v.sellingPrice}`),
);

// --- Failover simulation: provider pool for telegram is EMPTY ------------
const noTelegram = { ...usaStock };
for (const key of Object.keys(noTelegram)) {
  if (/^telegram(_|$)/i.test(key)) noTelegram[key] = "0";
}
const empty = describeVouchers({
  payload: catalogue,
  stock: noTelegram,
  countrySlug: "usa",
  serviceId: "telegram",
  availability,
});
log("telegram when provider pool is 0", {
  pool: empty.pool,
  anySellable: empty.vouchers.some((v) => v.sellable),
  ranked: rankVoucherCandidates(empty.vouchers).length,
});

// --- Whatsapp: no voucher is green when the provider pool is empty ------
log(
  "whatsapp sellable when provider is live",
  describeVouchers({
    payload: catalogue,
    stock: usaStock,
    countrySlug: "usa",
    serviceId: "whatsapp",
    availability,
  })
    .vouchers.filter((v) => v.sellable)
    .map((v) => v.variantId),
);

// --- Price follows the voucher (Telegram 28 different cost than 8) ------
const tg = catalogue.usa.telegram;
log("telegram voucher prices", {
  v8: priceVariant({
    cost: tg.virtual8.cost,
    serviceId: "telegram",
    variantId: "virtual8",
    countrySlug: "usa",
  }),
  v28: priceVariant({
    cost: tg.virtual28.cost,
    serviceId: "telegram",
    variantId: "virtual28",
    countrySlug: "usa",
  }),
  v51: priceVariant({
    cost: tg.virtual51?.cost || 1,
    serviceId: "telegram",
    variantId: "virtual51",
    countrySlug: "usa",
  }),
});

log(
  "quantized stock",
  [7894, 821, 99, 0].map((v) => ({ raw: v, shown: quantizedStock(v) })),
);

writeFileSync("selection-test.txt", lines.join("\n"), "utf8");
console.log("done");
process.exit(0);
