/**
 * Purchases - one shape for every kind of order a buyer can make
 * =================================================================
 *
 * Panda Number has THREE different backend records for a purchase and they are
 * deliberately NOT merged in the database:
 *
 *   number    GET /api/numbers                          (OTP verification number)
 *   account   GET /api/marketplace/orders?kind=account   (provider_orders row)
 *   telegram  GET /api/marketplace/orders?kind=telegram  (provider_orders row)
 *   product   GET /api/marketplace/my-purchases          (local Access Logs stock)
 *
 * These helpers only combine them at the PRESENTATION level (My Purchases): each
 * row keeps its own type, its own reference and its own id, and every action
 * (reveal credentials, check OTP, refresh an order) still calls the endpoint
 * that belongs to that record's family.
 */
import {
  NUMBER_STATUS,
  updateActivationStatus,
} from "../../wallet/activationStore";

export const PURCHASE_TYPES = Object.freeze({
  NUMBER: "number",
  ACCOUNT: "account",
  TELEGRAM: "telegram",
  PRODUCT: "product",
});

/** The tab ids used by My Purchases, and which rows belong to each. */
export const PURCHASE_TABS = [
  { id: "all", label: "All Purchases" },
  { id: "numbers", label: "Numbers" },
  { id: "accounts", label: "Accounts" },
  { id: "telegram", label: "Telegram" },
  { id: "other", label: "Other Products" },
];

export function tabForType(type) {
  if (type === PURCHASE_TYPES.NUMBER) return "numbers";
  if (type === PURCHASE_TYPES.TELEGRAM) return "telegram";
  if (type === PURCHASE_TYPES.ACCOUNT) return "accounts";
  return "other";
}

/** Which service ids already have an official logo in AppLogo.jsx. */
const KNOWN_LOGO_KEYS = new Set([
  "whatsapp",
  "telegram",
  "instagram",
  "facebook",
  "messenger",
  "tiktok",
  "twitter",
  "x",
  "snapchat",
  "discord",
  "signal",
  "viber",
  "wechat",
  "line",
  "kakaotalk",
  "skype",
  "linkedin",
  "pinterest",
  "reddit",
  "tumblr",
  "threads",
  "tinder",
  "gmail",
  "google",
  "googlevoice",
  "apple",
  "microsoft",
  "outlook",
  "hotmail",
  "yahoo",
  "protonmail",
  "youtube",
  "netflix",
  "spotify",
  "twitch",
  "openai",
  "chatgpt",
  "amazon",
  "paypal",
  "binance",
  "coinbase",
  "steam",
  "epicgames",
  "github",
  "dropbox",
  "uber",
  "airbnb",
]);

/** Provider group names ("Facebook accounts") -> a logo key. */
const GROUP_ALIASES = {
  "google voice": "googlevoice",
  "google mail": "gmail",
  "proton mail": "protonmail",
  "x (twitter)": "x",
  twitter: "x",
  "kakao talk": "kakaotalk",
  instagram: "instagram",
  whatsapp: "whatsapp",
  telegram: "telegram",
  facebook: "facebook",
  tiktok: "tiktok",
  gmail: "gmail",
  google: "google",
  youtube: "youtube",
  discord: "discord",
  snapchat: "snapchat",
  netflix: "netflix",
  spotify: "spotify",
  twitterx: "x",
  "epic games": "epicgames",
};

function firstToken(value) {
  return (
    String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")[0] || ""
  );
}

/**
 * The logo key for a purchase row. This NEVER invents a logo - it returns a key
 * only when the name is a real brand AppLogo knows, otherwise "" so the caller
 * shows a neutral generic tile instead of the wrong company's mark.
 */
export function resolvePurchaseLogo(name) {
  const raw = String(name || "")
    .trim()
    .toLowerCase();
  if (!raw) return "";
  if (KNOWN_LOGO_KEYS.has(raw)) return raw;
  if (GROUP_ALIASES[raw]) return GROUP_ALIASES[raw];
  const head = firstToken(raw);
  if (KNOWN_LOGO_KEYS.has(head)) return head;
  if (GROUP_ALIASES[head]) return GROUP_ALIASES[head];
  return "";
}

/** Classification bucket for a provider account service (My Purchases). */
export function accountTierOf(service) {
  const group = String(service?.group || "").toLowerCase();
  if (/telegram/.test(group)) return "telegram";
  if (
    /wholesale|open telegram/.test(String(service?.name || "").toLowerCase())
  ) {
    return "telegram";
  }
  return "accounts";
}

/**
 * Application key used for the logo / category of a provider account service.
 * The provider's own `display_group` is the application name (Facebook,
 * Instagram, ...), so the key is derived from it - never invented.
 */
export function applicationOf(service) {
  const group = String(service?.group || "").trim();
  if (!group) return "other";
  return (
    group
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "other"
  );
}

function numberWhen(item) {
  const created = item.createdAt;
  if (created) {
    const date = new Date(created);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return null;
}

/** Normalise one GET /api/numbers row. */
export function toNumberPurchase(item) {
  const code = item.code || null;
  return {
    key: `number:${item.id}`,
    type: PURCHASE_TYPES.NUMBER,
    id: item.id,
    name: item.service || "Verification number",
    logoKey: resolvePurchaseLogo(item.serviceId || item.service),
    reference: item.orderId || item.id,
    createdAt: numberWhen(item),
    dateLabel: item.dateStr || "",
    amount: Number(item.priceValue || 0),
    priceLabel: item.price || "",
    status: String(item.status || "WAITING").toUpperCase(),
    statusLabel: code
      ? "Code received"
      : String(item.status || "").toUpperCase() === "CANCELLED"
        ? "Cancelled"
        : String(item.status || "").toUpperCase() === "EXPIRED"
          ? "Expired"
          : "Waiting for code",
    details: {
      number: item.number,
      service: item.service,
      serviceId: item.serviceId,
      countryName: item.countryName,
      countryCode: item.countryCode,
      code,
      receivedAt: item.receivedAt || null,
      closedReason: item.closedReason || "",
      createdIso: numberWhen(item),
    },
    raw: item,
  };
}

/** Normalise one provider_orders row (account or Telegram family). */
export function toOrderPurchase(order) {
  const type =
    order.kind === PURCHASE_TYPES.TELEGRAM
      ? PURCHASE_TYPES.TELEGRAM
      : PURCHASE_TYPES.ACCOUNT;
  return {
    key: `${type}:${order.id}`,
    type,
    id: order.id,
    name:
      order.productName ||
      (type === "telegram" ? "Telegram product" : "Account"),
    logoKey: resolvePurchaseLogo(
      type === "telegram" ? "telegram" : order.productGroup,
    ),
    categoryLabel:
      type === "telegram" ? "Telegram" : order.productGroup || "Account",
    reference: order.reference,
    createdAt: order.createdAt,
    amount: Number(order.amount || 0),
    unitPrice: Number(order.unitPrice || 0),
    quantity: Number(order.quantity || 1),
    status: order.status,
    statusLabel: order.statusLabel || "Processing",
    paymentStatus: order.paymentStatus,
    refunded: Boolean(order.refunded),
    failureMessage: order.failureMessage || "",
    providerOrderId: order.providerOrderId || "",
    delivery: Array.isArray(order.delivery) ? order.delivery : [],
    details: { productGroup: order.productGroup || "" },
    raw: order,
  };
}

/** Normalise one local marketplace purchase row (encrypted access details). */
export function toProductPurchase(purchase) {
  return {
    key: `product:${purchase.id}`,
    type: PURCHASE_TYPES.PRODUCT,
    id: purchase.id,
    name: purchase.productName || "Marketplace product",
    logoKey: resolvePurchaseLogo(purchase.category),
    categoryLabel: purchase.categoryLabel || purchase.category || "Other",
    reference: purchase.reference,
    createdAt: purchase.createdAt,
    amount: Number(purchase.amount || 0),
    status:
      purchase.deliveryStatus === "Delivered" ? "completed" : "processing",
    statusLabel: purchase.deliveryStatus || "Delivered",
    delivery: [],
    needsAccessReveal: true,
    details: {},
    raw: purchase,
  };
}

/** Most recent first. Rows with an unreadable date sort to the bottom. */
export function sortPurchases(items) {
  return [...items].sort((a, b) => {
    const timeA = new Date(a.createdAt || 0).getTime();
    const timeB = new Date(b.createdAt || 0).getTime();
    return (
      (Number.isFinite(timeB) ? timeB : 0) -
      (Number.isFinite(timeA) ? timeA : 0)
    );
  });
}

export function matchesTab(item, tab) {
  if (tab === "all") return true;
  if (tab === "telegram") return item.type === PURCHASE_TYPES.TELEGRAM;
  return tabForType(item.type) === tab;
}

/**
 * Merge the local activation store's copy of a number into the server row:
 * a code polled on this device is shown immediately, and the number is written
 * back to the shared store so every other page sees the same status.
 */
export function markNumberCode(local, numberId, code, receivedAt) {
  const when = receivedAt ? new Date(receivedAt) : new Date();
  const iso = Number.isNaN(when.getTime())
    ? new Date().toISOString()
    : when.toISOString();
  try {
    updateActivationStatus(
      numberId,
      code ? NUMBER_STATUS.CODE_RECEIVED : local.status,
    );
  } catch {
    // The store is best-effort; the server row is authoritative.
  }
  return { ...local, code, receivedAt: iso };
}
