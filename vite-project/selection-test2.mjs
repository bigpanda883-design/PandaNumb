import { readFileSync, writeFileSync } from "node:fs";
import { getYankeeNumbersStatus } from "./server/yankeeService.js";
import {
  rankVoucherCandidates,
  describeVouchers,
} from "./server/voucherInventory.js";
import { getServiceAvailability } from "./server/db.js";

const lines = [];
const log = (label, value) =>
  lines.push(`== ${label}\n${JSON.stringify(value)}\n`);

const catalogue = await fetch(
  "https://www.accnumbers.com/api/v1/guest/prices",
).then((r) => r.json());
const usaStock = await getYankeeNumbersStatus("US");
const availability = getServiceAvailability();

const order = (serviceId, payload = catalogue, requestedVariantId = "") => {
  const described = describeVouchers({
    payload,
    stock: usaStock,
    countrySlug: "usa",
    serviceId,
    availability,
  });
  return rankVoucherCandidates(described.vouchers, { requestedVariantId }).map(
    (v) => `${v.variantId}:₦${v.sellingPrice}(stock ${v.stock})`,
  );
};

log("USA Facebook sellable order", order("facebook"));
log("telegram sellable order", order("telegram"));
log("telegram customer asks for 51", order("telegram", catalogue, "virtual51"));
log("whatsapp sellable order", order("whatsapp"));

// Whatever voucher each service really has, print it for the record.
for (const service of ["telegram", "whatsapp", "facebook"]) {
  const variants = catalogue.usa[service] || {};
  log(
    `usa ${service} vouchers`,
    Object.entries(variants).map(([id, v]) => ({
      id,
      stock: v.count,
      cost: v.cost,
    })),
  );
}

writeFileSync("selection-test2.txt", lines.join("\n"), "utf8");
console.log("done");
process.exit(0);
