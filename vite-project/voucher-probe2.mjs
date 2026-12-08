import { writeFileSync } from "node:fs";
import { getYankeeNumbersStatus } from "./server/yankeeService.js";

const lines = [];
for (const iso of ["US", "GB", "NG", "CA", "DE", "IN"]) {
  try {
    const stock = await getYankeeNumbersStatus(iso);
    const keys = Object.keys(stock || {});
    const groups = {};
    for (const key of keys) {
      const match = /^(.*)_([0-9]+)$/.exec(key);
      const base = match ? match[1] : key;
      const voucher = match ? match[2] : "none";
      groups[base] ||= {};
      groups[base][voucher] = stock[key];
    }
    const multi = Object.entries(groups).filter(
      ([, vouchers]) => Object.keys(vouchers).length > 1,
    );
    lines.push(
      `== ${iso}: ${keys.length} keys, ${multi.length} services with >1 voucher\n` +
        `  facebook: ${JSON.stringify(groups.facebook)}\n` +
        `  telegram: ${JSON.stringify(groups.telegram)}\n` +
        `  whatsapp: ${JSON.stringify(groups.whatsapp)}\n` +
        `  instagram: ${JSON.stringify(groups.instagram)}\n` +
        `  sample multi: ${JSON.stringify(multi.slice(0, 5))}\n` +
        `  voucher distribution: ${JSON.stringify(
          Object.entries(
            keys.reduce((acc, k) => {
              const m = /_([0-9]+)$/.exec(k);
              const v = m ? m[1] : "none";
              acc[v] = (acc[v] || 0) + 1;
              return acc;
            }, {}),
          ),
        )}\n`,
    );
  } catch (error) {
    lines.push(`== ${iso}: ERROR ${error?.code || error?.message}\n`);
  }
}
writeFileSync("voucher-probe2.txt", lines.join("\n"), "utf8");
console.log("done");
