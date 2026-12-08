import { writeFileSync } from "node:fs";
import {
  getYankeePrices,
  getYankeePricesRaw,
  getYankeeNumbersStatus,
} from "./server/yankeeService.js";

const lines = [];
async function run(label, fn) {
  try {
    const value = await fn();
    lines.push(
      `== ${label}\n${typeof value === "string" ? value : JSON.stringify(value)}\n`,
    );
  } catch (error) {
    lines.push(`== ${label}\nERROR ${error?.code || error?.message}\n`);
  }
}

await run("prices US", () => getYankeePrices("US"));
await run("prices US raw (fb/tg/wa)", async () => {
  const raw = await getYankeePricesRaw("US");
  const json = JSON.parse(raw);
  return {
    topKeys: Object.keys(json),
    facebook: json.facebook,
    telegram: json.telegram,
    whatsapp: json.whatsapp,
  };
});
await run("stock US", () => getYankeeNumbersStatus("US"));
await run("stock NG", () => getYankeeNumbersStatus("NG"));

writeFileSync("voucher-probe.txt", lines.join("\n"), "utf8");
console.log("done");
