/**
 * Probe the configured SMS provider (server-side key only) to learn exactly
 * which actions and response shapes it supports. Read-only: getBalance,
 * getNumbersStatus, getPrices, getListOfTopCountriesByService, getCountryByService.
 * Never purchases a number.
 */
import { readFileSync, writeFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(new URL("./.env.server", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter(
      (line) => line && !line.trim().startsWith("#") && line.includes("="),
    )
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    }),
);

const KEY = env.YANKEE_VERIFY_API_KEY || env.YANKEE_API_KEY || "";
const BASE =
  env.YANKEE_VERIFY_API_URL ||
  env.YANKEE_API_BASE_URL ||
  env.YANKEE_VERIFY_BASE_URL ||
  "https://yankee-verify-api.onrender.com/api/v1/handler_api.php";

const out = [];
function log(label, value) {
  out.push(`===== ${label} =====\n${value}\n`);
}

async function call(action, params = {}) {
  const url = new URL(BASE);
  url.searchParams.set("api_key", KEY);
  url.searchParams.set("action", action);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "")
      url.searchParams.set(k, String(v));
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  return `${res.status}\n${await res.text()}`;
}

const actions = [
  ["getBalance", {}],
  ["getNumbersStatus", { country: "US" }],
  ["getPrices", { country: "US" }],
  ["getPrices", { country: "US", service: "fb" }],
  ["getListOfTopCountriesByService", { service: "fb" }],
  ["getCountries", {}],
  ["getServicesList", {}],
];

for (const [action, params] of actions) {
  try {
    log(`${action} ${JSON.stringify(params)}`, await call(action, params));
  } catch (error) {
    log(
      `${action} ${JSON.stringify(params)}`,
      `ERROR ${error?.message || error}`,
    );
  }
}

writeFileSync(
  new URL("./provider-probe.txt", import.meta.url),
  out.join("\n"),
  "utf8",
);
console.log("written provider-probe.txt");
