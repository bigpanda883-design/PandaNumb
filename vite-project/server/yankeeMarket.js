/**
 * Yankee Verify - account & Telegram marketplace provider client
 * ===============================================================
 *
 * A thin, server-only wrapper around the provider's REST API:
 *
 *   GET  /accounts/services        -> { services[] }
 *   POST /accounts/order           -> order for one account service
 *   GET  /accounts/orders          -> every order (provider-wide)
 *   GET  /accounts/orders/{id}     -> one order
 *   GET  /telegram/categories      -> { categories[] }
 *   POST /telegram/order           -> one Telegram account
 *   GET  /telegram/orders          -> every Telegram order (provider-wide)
 *
 * SECURITY
 * --------
 * The API key is read from the SERVER environment only (`YANKEE_VERIFY_API_KEY`,
 * with `YANKEE_API_KEY` still honoured for existing deployments) and sent in the
 * `X-Api-Key` header. It is never returned to, or readable by, the browser.
 *
 * The provider's `GET /accounts/orders` and `GET /telegram/orders` return orders
 * for the WHOLE account on the provider. They are used for the admin console and
 * for status refresh of a known order id - never passed to a customer as-is.
 * Customer visibility is decided in yankeeMarketOrders.js from the local order
 * record and its user id.
 */

const PROVIDER_BASE =
  process.env.YANKEE_VERIFY_BASE_URL ||
  process.env.YANKEE_MARKET_BASE_URL ||
  "https://yankee-verify-api.onrender.com/api/v1";

const TIMEOUT_MS = 25_000;

/** Product families. Kept explicitly apart so orders can never be mixed. */
export const MARKET_KINDS = Object.freeze({
  ACCOUNT: "account",
  TELEGRAM: "telegram",
});

/** A business outcome the UI must show verbatim (not a crash). */
export class ProviderError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isProviderConfigured() {
  return Boolean(providerApiKey());
}

function providerApiKey() {
  return String(
    process.env.YANKEE_VERIFY_API_KEY || process.env.YANKEE_API_KEY || "",
  ).trim();
}

export function getProviderBase() {
  return String(PROVIDER_BASE).replace(/\/+$/, "");
}

/**
 * One provider request. Returns the parsed JSON body (or `{ text }` when the
 * provider answers with something that is not JSON).
 *
 * Failures are mapped to ProviderError so the caller can answer the browser
 * with a safe message: the provider's own body is never relayed verbatim to a
 * customer, and a timeout is a real, named outcome (not an empty object).
 */
async function providerRequest(path, { method = "GET", body, signal } = {}) {
  const key = providerApiKey();
  if (!key) {
    throw new ProviderError(
      503,
      "PROVIDER_NOT_CONFIGURED",
      "Account purchases are temporarily unavailable because the provider key is not configured on the server.",
    );
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const forwardAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", forwardAbort, { once: true });
  }

  const headers = { Accept: "application/json", "X-Api-Key": key };
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let response;
  try {
    response = await fetch(`${getProviderBase()}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new ProviderError(
        504,
        "PROVIDER_TIMEOUT",
        "The provider took too long to answer. Nothing was charged. Please try again.",
      );
    }
    throw new ProviderError(
      502,
      "PROVIDER_UNAVAILABLE",
      "The provider could not be reached. Nothing was charged. Please try again.",
    );
  } finally {
    clearTimeout(timeoutId);
    if (signal) signal.removeEventListener("abort", forwardAbort);
  }

  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const providerMessage =
      (payload && (payload.message || payload.error)) || "";
    // The provider's OWN account is out of money. That is an operator problem,
    // not the buyer's: it must read as a provider failure (and be refunded), never
    // as a successful purchase, and never as "insufficient wallet".
    if (/insufficient[_ ]?balance/i.test(String(providerMessage))) {
      console.error(
        `[yankee] ${method} ${path} -> ${response.status} provider balance exhausted`,
      );
      throw new ProviderError(
        502,
        "PROVIDER_BALANCE_LOW",
        "The provider can no longer fulfil this order right now.",
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new ProviderError(
        503,
        "PROVIDER_AUTH_FAILED",
        "The provider rejected the server's API key. Please contact support.",
      );
    }
    if (response.status === 400 || response.status === 422) {
      throw new ProviderError(
        400,
        "PROVIDER_REJECTED",
        String(providerMessage) ||
          "The provider rejected this request. Check the product and quantity.",
      );
    }
    if (response.status === 404) {
      throw new ProviderError(
        404,
        "PROVIDER_NOT_FOUND",
        "That product or order was not found by the provider.",
      );
    }
    if (response.status === 429) {
      throw new ProviderError(
        429,
        "PROVIDER_RATE_LIMITED",
        "The provider is busy right now. Please try again in a moment.",
      );
    }
    console.error(
      `[yankee] ${method} ${path} -> ${response.status} ${String(text).slice(0, 200)}`,
    );
    throw new ProviderError(
      502,
      "PROVIDER_ERROR",
      "The provider could not complete this request. Nothing was charged. Please try again.",
    );
  }

  if (payload === null) return { text };
  return payload;
}

/* ------------------------------------------------------------------ catalogue */

function scriptTags(text) {
  return String(text || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function round2(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

/** Availability bucket for a service row, mirroring the marketplace UI. */
function stockStatusOf(stock, outOfStock) {
  if (outOfStock || stock <= 0) return "out_of_stock";
  if (stock <= 5) return "low_stock";
  return "available";
}

/**
 * Normalise one provider account service.
 *
 * The provider's price_ngn ALREADY contains the website markup, new-user pricing
 * and account discounts. It is passed through unchanged - no multiplier, no
 * discount, no rounding beyond two decimals.
 */
export function normaliseAccountService(row = {}) {
  const id = row.service ?? row.id ?? "";
  const name = String(row.name || "").trim() || `Service ${id}`;
  const min = Math.max(1, Math.floor(Number(row.min) || 1));
  const stock = Math.max(0, Math.floor(Number(row.stock) || 0));
  const max = Math.max(min, Math.floor(Number(row.max) || stock || min));
  const group = String(row.display_group || row.group || "Other").trim();
  return {
    id: String(id),
    serviceId: String(id),
    kind: MARKET_KINDS.ACCOUNT,
    name,
    group,
    category: `acc-${slugify(group)}`,
    categoryLabel: group,
    description: scriptTags(row.description),
    descriptionHtml: String(row.description || ""),
    price: round2(row.price_ngn),
    min,
    max: Math.min(max, Math.max(stock, min)),
    stock,
    outOfStock: Boolean(row.out_of_stock),
    availability: stockStatusOf(stock, row.out_of_stock),
  };
}

/**
 * Normalise one Telegram category.
 *
 * Telegram has DISTINCT products: ordinary Telegram numbers and
 * wholesale/open Telegram accounts. The provider returns their real ids and
 * labels; the `product` label below is derived only from what the provider
 * actually returned, never from a guessed category code.
 */
export function normaliseTelegramCategory(row = {}) {
  const id = String(row.id ?? "");
  const label = String(row.label || "").trim() || "Telegram product";
  const available = Math.max(0, Math.floor(Number(row.available) || 0));
  const product = telegramProductOf(label);
  return {
    id,
    kind: MARKET_KINDS.TELEGRAM,
    label,
    name: label,
    product,
    productLabel: TELEGRAM_PRODUCT_LABELS[product],
    countryCode: String(row.country_code || "").toUpperCase(),
    description: scriptTags(row.description),
    price: round2(row.price_ngn),
    available,
    min: 1,
    max: Math.max(1, available),
    stock: available,
    availability: stockStatusOf(available, false),
  };
}

const TELEGRAM_PRODUCT_LABELS = Object.freeze({
  number: "Telegram number (verification)",
  wholesale: "Wholesale / open Telegram account",
  whatsapp: "WhatsApp SMS login",
  other: "Other Telegram product",
});

/**
 * Group a Telegram category by the product it actually is, using the provider's
 * own label. Anything unrecognised stays in `other` with the provider's label
 * shown verbatim - so a new wholesale product appears on its own instead of
 * being folded into ordinary numbers.
 */
export function telegramProductOf(label) {
  const text = String(label || "").toLowerCase();
  if (/whatsapp/.test(text)) return "whatsapp";
  if (/wholesale|open\s*(account|telegram)|bulk/.test(text)) return "wholesale";
  if (/telegram/.test(text)) return "number";
  return "other";
}

function slugify(value) {
  return (
    String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "other"
  );
}

/* --------------------------------------------------------------- provider calls */

/** GET /accounts/services (live prices, stock and per-product quantity limits). */
export async function fetchAccountServices({ signal } = {}) {
  const payload = await providerRequest("/accounts/services", { signal });
  const rows = Array.isArray(payload?.services)
    ? payload.services
    : Array.isArray(payload)
      ? payload
      : [];
  return rows.map(normaliseAccountService).filter((item) => item.id);
}

/** GET /telegram/categories (live prices, stock and the real product ids). */
export async function fetchTelegramCategories({ signal } = {}) {
  const payload = await providerRequest("/telegram/categories", { signal });
  const rows = Array.isArray(payload?.categories)
    ? payload.categories
    : Array.isArray(payload)
      ? payload
      : [];
  return rows.map(normaliseTelegramCategory).filter((item) => item.id);
}

/** POST /accounts/order  { service, quantity } */
export async function placeAccountOrder({ service, quantity, signal } = {}) {
  const payload = await providerRequest("/accounts/order", {
    method: "POST",
    body: { service: Number(service), quantity: Number(quantity) },
    signal,
  });
  return payload;
}

/** POST /telegram/order  { category_id, qty } */
export async function placeTelegramOrder({ categoryId, qty, signal } = {}) {
  const payload = await providerRequest("/telegram/order", {
    method: "POST",
    body: { category_id: String(categoryId), qty: Number(qty) },
    signal,
  });
  return payload;
}

/** GET /accounts/orders - provider-wide history (admin only). */
export async function fetchProviderAccountOrders({ signal } = {}) {
  const payload = await providerRequest("/accounts/orders", { signal });
  return Array.isArray(payload?.orders)
    ? payload.orders
    : Array.isArray(payload)
      ? payload
      : [];
}

/** GET /telegram/orders - provider-wide history (admin only). */
export async function fetchProviderTelegramOrders({ signal } = {}) {
  const payload = await providerRequest("/telegram/orders", { signal });
  return Array.isArray(payload?.accounts)
    ? payload.accounts
    : Array.isArray(payload?.orders)
      ? payload.orders
      : Array.isArray(payload)
        ? payload
        : [];
}

/** GET /accounts/orders/{order_id} - one account order. */
export async function fetchProviderAccountOrder(orderId, { signal } = {}) {
  const payload = await providerRequest(
    `/accounts/orders/${encodeURIComponent(orderId)}`,
    { signal },
  );
  return payload?.order || payload?.data || payload;
}

/**
 * Provider order ids and statuses.
 *
 * The provider documents neither an id field name nor a status vocabulary, so
 * both are read defensively from the fields seen in the API (`order_id`,
 * `id`, `status`). Unknown status strings are kept verbatim and mapped to the
 * neutral "processing" bucket - never to "completed".
 */
export function pickOrderId(order) {
  if (!order || typeof order !== "object") return "";
  return String(
    order.order_id ??
      order.orderId ??
      order.id ??
      order.order ??
      order.reference ??
      "",
  );
}

export function pickOrderStatus(order) {
  if (!order || typeof order !== "object") return "";
  return String(order.status ?? order.order_status ?? order.orderStatus ?? "")
    .trim()
    .toUpperCase();
}

export const ORDER_STATUSES = Object.freeze({
  COMPLETED: "completed",
  PROCESSING: "processing",
  PENDING: "pending",
  FAILED: "failed",
  CANCELLED: "cancelled",
  REFUNDED: "refunded",
});

const STATUS_MAP = [
  [
    ORDER_STATUSES.COMPLETED,
    /^(COMPLETED|COMPLETE|DONE|SUCCESS|SUCCESSFUL|DELIVERED|OK|PAID)$/,
  ],
  [ORDER_STATUSES.CANCELLED, /^(CANCEL(LED)?|CANCELLED_BY_PROVIDER)$/],
  [ORDER_STATUSES.REFUNDED, /^(REFUND(ED)?|REVERSED)$/],
  [ORDER_STATUSES.FAILED, /^(FAILED|FAIL|ERROR|REJECTED|DECLINED|EXPIRED)$/],
  [ORDER_STATUSES.PENDING, /^(PENDING|QUEUED|WAITING|NEW|CREATED|AWAITING.*)$/],
  [
    ORDER_STATUSES.PROCESSING,
    /^(PROCESSING|IN_PROGRESS|INPROGRESS|RUNNING|PARTIAL)$/,
  ],
];

/** Map a provider status string onto the normalised status used internally. */
export function mapOrderStatus(raw) {
  const status = String(raw || "")
    .trim()
    .toUpperCase();
  if (!status) return ORDER_STATUSES.PROCESSING;
  for (const [normalised, pattern] of STATUS_MAP) {
    if (pattern.test(status)) return normalised;
  }
  return ORDER_STATUSES.PROCESSING;
}

/**
 * True only when the provider has actually delivered the account.
 *
 * A "completed" status alone is not enough: the delivery payload must carry
 * something a buyer can log in with. Nothing is ever invented here.
 */
export function isDelivered(order) {
  const status = mapOrderStatus(pickOrderStatus(order));
  if (status !== ORDER_STATUSES.COMPLETED) return false;
  return extractDeliveredItems(order).length > 0;
}

/**
 * Pull the delivered account strings out of a provider order.
 *
 * The provider returns the bought accounts in `accounts` (array) and/or
 * `delivery`/`credentials`/`account`. Each entry is normalised to
 * `{ account, username, password, extra, raw }`. If the provider only supplies a
 * single string (e.g. "email:password:2fa:token"), it is kept verbatim in
 * `account` and split on ':' only for the copyable username/password fields.
 */
export function extractDeliveredItems(order) {
  if (!order || typeof order !== "object") return [];
  const source =
    order.accounts ??
    order.delivery ??
    order.credentials ??
    order.deliveries ??
    order.items ??
    order.account ??
    null;
  if (!source) return [];

  const list = Array.isArray(source) ? source : [source];
  return list
    .map((entry, index) => {
      if (entry === null || entry === undefined) return null;
      if (typeof entry === "string") {
        return normaliseDeliveredString(entry, index);
      }
      if (typeof entry !== "object")
        return normaliseDeliveredString(String(entry), index);
      const raw =
        entry.account ?? entry.credentials ?? entry.data ?? entry.login ?? "";
      const plain =
        typeof raw === "string"
          ? raw
          : raw && typeof raw === "object"
            ? ""
            : String(raw ?? "");
      const base = normaliseDeliveredString(
        plain || JSON.stringify(entry),
        index,
      );
      return {
        ...base,
        username: String(
          entry.username ?? entry.email ?? entry.login ?? base.username ?? "",
        ),
        password: String(entry.password ?? entry.pass ?? base.password ?? ""),
        extra: entry.extra ?? entry.details ?? null,
      };
    })
    .filter(Boolean);
}

function normaliseDeliveredString(text, index) {
  const account = String(text || "").trim();
  const parts = account.split(":");
  return {
    index,
    account,
    username: parts.length > 1 ? parts[0].trim() : "",
    password: parts.length > 2 ? parts[1].trim() : "",
    extra: parts.length > 2 ? parts.slice(2).join(":") : null,
  };
}

/**
 * Public shape of a provider order for the ADMIN console.
 *
 * Provider-wide lists must not be mistaken for one customer's orders, so the
 * family (`kind`) is always attached.
 */
export function toAdminOrder(order, kind) {
  return {
    kind,
    providerOrderId: pickOrderId(order),
    status: pickOrderStatus(order),
    normalisedStatus: mapOrderStatus(pickOrderStatus(order)),
    createdAt:
      order?.created_at ??
      order?.createdAt ??
      order?.date ??
      order?.purchased_at ??
      null,
    raw: order,
  };
}
