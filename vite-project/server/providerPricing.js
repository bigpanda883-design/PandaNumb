/**
 * Panda Number - provider marketplace pricing & visibility
 * ========================================================
 *
 * The Yankee Verify catalogue already returns a naira price that includes the
 * provider's website markup, new-user pricing and account discounts. That figure
 * is the PROVIDER PRICE and is never altered here. Panda Number sells on top of
 * it with one operator decision per provider product:
 *
 *   provider price    the live `price_ngn` from the provider API (read-only)
 *   selling price     what Panda Number charges (defaults to the provider price)
 *   markup %          optional extra percentage applied to the provider price
 *   enabled           false = hidden from the user marketplace and not purchasable
 *
 * The same table is the ONE product source for both sides of the marketplace:
 * the admin screen writes it, the user catalogue reads it, and the purchase
 * route re-reads it before debiting the wallet. A price the browser sends is
 * never trusted.
 */
import db, { nowIso } from "./db.js";

db.exec(`
  CREATE TABLE IF NOT EXISTS provider_product_settings (
    kind          TEXT NOT NULL,
    provider_id   TEXT NOT NULL,
    enabled       INTEGER NOT NULL DEFAULT 1,
    markup_percent REAL NOT NULL DEFAULT 0,
    price         REAL,
    updated_by    TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    PRIMARY KEY (kind, provider_id)
  );
`);

/** One retention window is plenty: the table is small and read per catalogue. */
const MAX_MARKUP_PERCENT = 500;
const MAX_PRICE = 10_000_000;

function round2(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

/**
 * The saved settings of one provider product, or null when the operator has
 * never touched it (in which case the product is enabled at the provider price).
 */
export function getProviderProductSetting(kind, providerId) {
  const row = db
    .prepare(
      "SELECT * FROM provider_product_settings WHERE kind = ? AND provider_id = ?",
    )
    .get(String(kind), String(providerId));
  if (!row) return null;
  return {
    kind: row.kind,
    providerId: row.provider_id,
    enabled: Boolean(row.enabled),
    markupPercent: Number(row.markup_percent) || 0,
    price: row.price == null ? null : Number(row.price),
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

/** Every saved setting for a product family (accounts or telegram). */
export function listProviderProductSettings(kind) {
  const rows = db
    .prepare(
      "SELECT * FROM provider_product_settings WHERE kind = ? ORDER BY updated_at DESC",
    )
    .all(String(kind));
  const map = new Map();
  rows.forEach((row) => {
    map.set(String(row.provider_id), {
      kind: row.kind,
      providerId: row.provider_id,
      enabled: Boolean(row.enabled),
      markupPercent: Number(row.markup_percent) || 0,
      price: row.price == null ? null : Number(row.price),
      updatedBy: row.updated_by,
      updatedAt: row.updated_at,
    });
  });
  return map;
}

/**
 * Work out the selling price for one provider product.
 *
 * `savedPrice` wins when it is set. Otherwise any configured markup is applied
 * to the PROVIDER price (the same price the provider will charge us), and the
 * result is kept at two decimals. Nothing is ever added when no markup is set.
 */
export function computeSellingPrice(providerPrice, setting) {
  const base = round2(providerPrice);
  if (!Number.isFinite(base) || base <= 0) return 0;
  if (setting && Number(setting.price) > 0) {
    return round2(Math.min(Number(setting.price), MAX_PRICE));
  }
  const markup = Math.min(
    Math.max(Number(setting?.markupPercent) || 0, 0),
    MAX_MARKUP_PERCENT,
  );
  return round2(base * (1 + markup / 100));
}

/**
 * Attach pricing + visibility to a normalised catalogue row.
 *
 * The provider's original `price` is preserved as `providerPrice`; `price`
 * becomes the Panda Number selling price so the existing UI (which shows
 * `price`) and the purchase route (which charges `price`) agree.
 */
export function applyProviderSettings(item, setting) {
  if (!item) return item;
  const providerPrice = round2(item.price);
  const sellingPrice = computeSellingPrice(providerPrice, setting);
  const enabled = setting ? Boolean(setting.enabled) : true;
  return {
    ...item,
    providerPrice,
    providerPriceDisplay: providerPrice,
    markupPercent: setting ? Number(setting.markupPercent) || 0 : 0,
    sellingPrice,
    price: sellingPrice,
    enabled,
    sellsAtProviderPrice: sellingPrice === providerPrice,
    priceSource: setting && Number(setting.price) > 0 ? "custom" : "provider",
    availability: enabled ? item.availability : "disabled",
  };
}

/**
 * Save one product's operator settings. Validates numbers; the provider price is
 * passed in so a price below the provider cost is recorded plainly (the
 * operator owns the price) but never allowed to be zero or negative.
 */
export function saveProviderProductSetting({
  kind,
  providerId,
  providerPrice,
  enabled,
  markupPercent,
  price,
  updatedBy = "",
}) {
  const family = String(kind || "").trim();
  const id = String(providerId || "").trim();
  if (!family || !id) {
    throw new Error("A product needs its kind and provider id.");
  }

  const markup = Number(markupPercent);
  if (
    markupPercent !== undefined &&
    markupPercent !== null &&
    markupPercent !== ""
  ) {
    if (!Number.isFinite(markup) || markup < 0 || markup > MAX_MARKUP_PERCENT) {
      throw new Error(`Markup must be between 0% and ${MAX_MARKUP_PERCENT}%.`);
    }
  }

  let sellingPrice = null;
  if (price !== undefined && price !== null && price !== "") {
    const parsed = Number(price);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new Error("Enter a selling price greater than zero.");
    }
    if (parsed > MAX_PRICE) {
      throw new Error("That price is above the maximum allowed selling price.");
    }
    sellingPrice = round2(parsed);
  }

  const existing = getProviderProductSetting(family, id);
  const nextEnabled =
    enabled === undefined ? (existing?.enabled ?? true) : Boolean(enabled);
  const nextMarkup =
    markupPercent === undefined ||
    markupPercent === null ||
    markupPercent === ""
      ? (existing?.markupPercent ?? 0)
      : round2(markup);
  const nextPrice =
    sellingPrice !== null ? sellingPrice : (existing?.price ?? null);

  const now = nowIso();
  db.prepare(
    `INSERT INTO provider_product_settings
       (kind, provider_id, enabled, markup_percent, price, updated_by,
        created_at, updated_at)
     VALUES (@kind, @providerId, @enabled, @markupPercent, @price, @updatedBy,
             @now, @now)
     ON CONFLICT(kind, provider_id) DO UPDATE SET
       enabled = excluded.enabled,
       markup_percent = excluded.markup_percent,
       price = excluded.price,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`,
  ).run({
    kind: family,
    providerId: id,
    enabled: nextEnabled ? 1 : 0,
    markupPercent: nextMarkup,
    price: nextPrice,
    updatedBy,
    now,
  });

  const setting = getProviderProductSetting(family, id);
  return {
    setting,
    sellingPrice: computeSellingPrice(providerPrice, setting),
  };
}

export { MAX_MARKUP_PERCENT, MAX_PRICE };
