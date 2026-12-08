/**
 * Panda Number - live numbers inventory & voucher selection
 * =========================================================
 *
 * THE DATA
 * --------
 * Two real sources, never a hardcoded figure:
 *
 *   1. The number provider (Yankee Verify) stock call `getNumbersStatus`
 *      answers per country and SERVICE, e.g. for the USA:
 *         { "facebook_0": "824", "telegram_0": "63", "whatsapp_10": "0", ... }
 *      That key is the provider's stock POOL for the service. A service it does
 *      not list, or lists with 0, cannot issue a number.
 *
 *   2. The ACC Numbers catalogue (`/api/prices`) lists, per country/service,
 *      the VOUCHERS (virtual8, virtual28, virtual51, ...) each with a `count`
 *      (available stock) and `cost` (what the provider charges for that voucher).
 *
 * A voucher is therefore only sellable when BOTH agree it has stock: the
 * provider has a live pool for the service, and that voucher is in stock in the
 * catalogue. The purchase route re-reads the provider immediately before buying
 * and refuses if the pool is empty - so a stale catalogue count can never turn
 * into a sale for a number the provider cannot issue.
 *
 * THE RULES (admin-controlled, db.js `voucher_rules`)
 * --------------------------------------------------
 *   enabled   = 0  -> never sold, never selected
 *   priority       -> lower number is preferred (Telegram: voucher 8 at 0,
 *                     voucher 28 at 1)
 *   allow_auto = 0 -> may be bought only when explicitly chosen; the automatic
 *                     failover will not substitute it (Telegram: voucher 51)
 *   price          -> exact selling price for that voucher (Telegram: 8 = ₦2,000,
 *                     28 = ₦2,500)
 *
 * Failover ALWAYS stays inside the requested country + service. It never picks
 * a different country or application to fill an order.
 */

import { getYankeeNumbersStatus, YANKEE_COUNTRY_MAP } from "./yankeeService.js";
import { resolveProviderService } from "./providerMapping.js";
import { getCountryEntry } from "../src/config/countryCatalog.js";
import {
  getPricingConfig,
  getVoucherRule,
  priceVariant,
  resolveCatalogueService,
} from "./pricing.js";

/**
 * Country slug -> provider ISO-2 (the code `getNumbersStatus` expects).
 * Reuses the app's own country catalogue; unknown slugs fall back to the page's
 * own aliases so a slug the catalogue ships with is still resolved.
 */
const SLUG_ALIASES = {
  usa: "US",
  uk: "GB",
  england: "GB",
  uae: "AE",
  drc: "CD",
  congo: "CG",
  southkorea: "KR",
};

export function providerIsoForSlug(slug) {
  const key = String(slug || "").trim();
  if (!key) return "";
  if (/^[a-z]{2}$/i.test(key)) return key.toUpperCase();
  const lower = key.toLowerCase().replace(/[^a-z]/g, "");
  if (SLUG_ALIASES[lower]) return SLUG_ALIASES[lower];
  const entry = getCountryEntry(lower);
  if (entry?.iso) return entry.iso;
  return YANKEE_COUNTRY_MAP[lower] || "";
}

/**
 * How many numbers the provider can issue for this service in this country.
 * Parses the real payload keys: "facebook_0", "facebook_28", "whatsapp_10".
 *
 * @returns {null | {total:number, keys:string[]}} null = no live data
 */
export function providerPoolForService(stock, providerService) {
  if (!stock || typeof stock !== "object") return null;
  const code = String(providerService || "").toLowerCase();
  if (!code) return null;

  let total = 0;
  let matched = false;
  for (const [key, value] of Object.entries(stock)) {
    const base = key.toLowerCase().replace(/_\d+$/, "");
    if (base !== code && !base.startsWith(`${code}_`)) continue;
    matched = true;
    const count = Number(value);
    if (Number.isFinite(count) && count > 0) total += count;
  }
  return matched ? { total, keys: Object.keys(stock) } : null;
}

/** Live provider stock for a country, or a tagged error. */
export async function fetchProviderStock(slug, { signal } = {}) {
  const iso = providerIsoForSlug(slug);
  if (!iso) {
    return {
      error: {
        status: 400,
        code: "WRONG_COUNTRY",
        message: "That country is not supported.",
      },
    };
  }
  try {
    const stock = await getYankeeNumbersStatus(iso);
    return { iso, stock: stock && typeof stock === "object" ? stock : {} };
  } catch (error) {
    // The provider runs on a cold host that occasionally drops one connection.
    // One retry separates a transient blip from a real outage, so a customer is
    // not told "inventory unavailable" for a stock call that would have worked
    // a second later.
    if (!signal?.aborted && isRetryableProviderError(error)) {
      try {
        const stock = await getYankeeNumbersStatus(iso);
        return { iso, stock: stock && typeof stock === "object" ? stock : {} };
      } catch (retryError) {
        error = retryError;
      }
    }
    const code = String(
      error?.code || error?.message || "PROVIDER_UNREACHABLE",
    );
    return {
      error: {
        status: code === "PROVIDER_TIMEOUT" ? 504 : 502,
        code,
        message:
          code === "WRONG_COUNTRY" || code === "ERROR"
            ? "The provider does not offer this country."
            : "Live inventory is temporarily unavailable. Please try again.",
      },
    };
  }
}

/** Transport/timeout failures only - a provider ANSWER is never retried. */
function isRetryableProviderError(error) {
  if (error?.code === "PROVIDER_NOT_CONFIGURED") return false;
  if (error?.name === "TimeoutError" || error?.name === "AbortError")
    return true;
  const message = String(error?.message || "");
  return (
    !error?.code ||
    error.code === "PROVIDER_TIMEOUT" ||
    /fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket/i.test(message)
  );
}

/**
 * Every voucher of one service in one country, with its REAL stock, provider
 * cost, selling price and whether the operator allows it. This is the single
 * description used by the admin inventory screen and the customer Buy page.
 *
 * @param {object} args
 * @param {object} args.payload      the provider catalogue (pricesCache.payload)
 * @param {object} args.stock        the provider stock payload for the country
 * @param {string} args.countrySlug
 * @param {string} args.serviceId    catalogue card id (e.g. "facebook")
 * @param {Map}    args.availability service_availability map
 */
export function describeVouchers({
  payload,
  stock,
  countrySlug,
  serviceId,
  availability,
}) {
  const catalogueService = resolveCatalogueService(serviceId) || serviceId;
  const variants = payload?.[countrySlug]?.[catalogueService];
  const mapping = resolveProviderService(serviceId);
  const providerService = mapping?.providerService || serviceId;
  const pool = providerPoolForService(stock, providerService);
  const serviceEnabled = availability?.get?.(serviceId) !== false;
  const pricing = getPricingConfig();

  const rows = [];
  if (!variants || typeof variants !== "object") {
    return { vouchers: rows, pool, serviceEnabled, providerService };
  }

  for (const [variantId, info] of Object.entries(variants)) {
    if (!info || typeof info !== "object") continue;
    const cost = Number(info.cost);
    const stockCount = Number(info.count);
    if (!Number.isFinite(cost) || cost <= 0) continue;
    if (!Number.isFinite(stockCount) || stockCount < 0) continue;

    const rule = getVoucherRule(countrySlug, serviceId, variantId);
    const priced = priceVariant(
      { cost, serviceId, variantId, countrySlug },
      pricing,
    );
    const enabled = rule ? rule.enabled !== false : true;
    const allowAuto = rule ? rule.allowAuto !== false : true;
    const priority = rule ? Number(rule.priority) : 100;

    // TWO independent facts must agree before a number can be sold:
    //  - the provider must be able to issue for this service at all (pool),
    //  - the voucher itself must have stock in the catalogue.
    const providerLive = pool === null ? false : pool.total > 0;
    const voucherInStock = stockCount > 0;
    const hasPrice = Boolean(priced && priced.status !== "below-min-profit");
    const sellable =
      enabled && serviceEnabled && hasPrice && providerLive && voucherInStock;

    let unavailableReason = null;
    if (!enabled) unavailableReason = "Disabled by admin";
    else if (!serviceEnabled) unavailableReason = "Service switched off";
    else if (!hasPrice)
      unavailableReason = "Not profitable at the provider cost";
    else if (!providerLive) unavailableReason = "Provider has no stock";
    else if (!voucherInStock) unavailableReason = "Voucher out of stock";

    rows.push({
      variantId,
      voucher: Number(String(variantId).replace(/\D/g, "")) || null,
      stock: stockCount,
      providerCost: cost,
      sellingPrice: sellable ? priced.price : null,
      autoPrice: priced?.price ?? null,
      profit: sellable ? priced.profit : null,
      priceSource: priced?.priceSource || "auto",
      priority,
      enabled,
      allowAuto,
      sellable,
      unavailableReason,
      hasExplicitPrice: Boolean(rule && Number(rule.price) > 0),
      updatedAt: rule?.updatedAt || null,
      note: rule?.note || "",
    });
  }

  return { vouchers: rows, pool, serviceEnabled, providerService };
}

/**
 * Order the candidate vouchers for a purchase (or for a displayed default).
 *
 * The order is deliberately NOT "cheapest first":
 *   1. the customer's explicitly chosen voucher, while it is sellable,
 *   2. otherwise vouchers the operator allowed for automatic selection, by
 *      admin priority (Telegram 8 before 28), then by price, then by stock
 *      (never by a cheaper voucher that is out of stock).
 *
 * A voucher the operator disabled, or excluded from automatic selection, is only
 * ever returned when it was the user's explicit choice.
 */
export function rankVoucherCandidates(
  vouchers,
  { requestedVariantId = "" } = {},
) {
  const sellable = vouchers.filter((voucher) => voucher.sellable);
  if (sellable.length === 0) return [];

  if (requestedVariantId) {
    const requested = sellable.find((v) => v.variantId === requestedVariantId);
    if (requested) {
      const rest = sellable
        .filter((v) => v.variantId !== requestedVariantId && v.allowAuto)
        .sort(compareVouchers);
      return [requested, ...rest];
    }
  }

  // Nothing explicitly chosen: only automatic-eligible vouchers, in admin order.
  return sellable.filter((v) => v.allowAuto).sort(compareVouchers);
}

function compareVouchers(a, b) {
  return (
    a.priority - b.priority ||
    (a.sellingPrice ?? a.autoPrice ?? 0) -
      (b.sellingPrice ?? b.autoPrice ?? 0) ||
    b.stock - a.stock
  );
}

/**
 * The voucher to preselect when the customer has not chosen one.
 *
 * A voucher the operator gave an EXPLICIT preference (priority below the default
 * 100) wins over an unpriced one, even when the unpriced one is cheaper: the
 * preference is an instruction, not a tie-breaker. When nothing is preferred,
 * the cheapest in-stock voucher is shown (the operator can pin any voucher with
 * a priority from the Numbers Inventory screen).
 */
function defaultCandidate(vouchers) {
  const eligible = vouchers.filter((v) => v.sellable && v.allowAuto);
  if (eligible.length === 0) return null;
  const preferred = eligible
    .filter((v) => Number(v.priority) < 100)
    .sort(compareVouchers)[0];
  return preferred || [...eligible].sort(compareVouchers)[0];
}

/**
 * The voucher the Buy page should preselect for a country + service.
 * This is what the customer sees as "USA · Telegram · Voucher 8 · ₦2,000".
 */
export function preferredVoucher({
  payload,
  stock,
  countrySlug,
  serviceId,
  availability,
}) {
  const described = describeVouchers({
    payload,
    stock,
    countrySlug,
    serviceId,
    availability,
  });
  const ranked = rankVoucherCandidates(described.vouchers);
  return {
    ...described,
    candidates: ranked,
    selected: defaultCandidate(described.vouchers) || ranked[0] || null,
  };
}

/** Everything the customer can buy for ONE service, across every country. */
export function buildServiceInventory({
  payload,
  stockBySlug,
  serviceId,
  availability,
}) {
  const countries = [];
  for (const countrySlug of Object.keys(payload || {})) {
    const stock = stockBySlug[countrySlug];
    const described = preferredVoucher({
      payload,
      stock: stock || {},
      countrySlug,
      serviceId,
      availability,
    });
    const sellable = described.vouchers.filter((v) => v.sellable);
    if (sellable.length === 0) continue;
    const selected = described.selected;
    countries.push({
      countrySlug,
      providerId: providerIsoForSlug(countrySlug) || null,
      providerLive: described.pool ? described.pool.total > 0 : false,
      selected,
      vouchers: described.vouchers.sort((a, b) => compareVouchers(a, b)),
      totalStock: sellable.reduce((sum, v) => sum + v.stock, 0),
    });
  }
  return countries.sort(
    (a, b) =>
      Number(b.providerLive) - Number(a.providerLive) ||
      (a.selected?.sellingPrice ?? 0) - (b.selected?.sellingPrice ?? 0) ||
      a.countrySlug.localeCompare(b.countrySlug),
  );
}

/** True when the service has a configured selling price at all. */
export function quantizedStock(rawStock, { step = 100 } = {}) {
  const count = Number(rawStock);
  if (!Number.isFinite(count) || count <= 0) return 0;
  return Math.max(1, Math.floor(count / step) * step);
}
