/**
 * Panda Number - provider marketplace orders (accounts + Telegram)
 * ================================================================
 *
 * A buyer pays from the Panda wallet and Panda Number buys the product from the
 * Yankee Verify provider. The money movement and the order record must never
 * disagree, so every purchase runs in a fixed, auditable sequence:
 *
 *   1. VALIDATE against the PROVIDER's live catalogue (price, stock, quantity
 *      limits). The price charged is the provider's price - never a number the
 *      browser sent.
 *   2. CHECK the wallet and RESERVE the amount with a real ledger debit
 *      (debitWallet: balance check + subtraction in one SQL statement).
 *   3. WRITE the local order row (status `processing`) with a UNIQUE
 *      (user_id, idempotency_key) index, so a double-click or a retried request
 *      can never create a second provider order.
 *   4. CALL the provider. If the provider rejects or times out, the reservation
 *      is REFUNDED (creditWallet with the order reference) and the order is
 *      marked `failed` - the buyer is not charged for something not delivered.
 *   5. Otherwise the order keeps the provider's real order id and status. The
 *      status is refreshed later with `refreshOrder`, which also refunds a
 *      provider order that ends up failed/cancelled.
 *
 * Customer reads are ALWAYS scoped by `user_id`. Provider-wide order lists are
 * only used by the admin console and by a targeted refresh of a known order id.
 */
import crypto from "node:crypto";
import db, {
  creditWallet,
  debitWallet,
  getUserById,
  nowIso,
  LEDGER_REASONS,
} from "./db.js";
import {
  ProviderError,
  MARKET_KINDS,
  ORDER_STATUSES,
  fetchAccountServices,
  fetchTelegramCategories,
  placeAccountOrder,
  placeTelegramOrder,
  fetchProviderAccountOrder,
  fetchProviderAccountOrders,
  fetchProviderTelegramOrders,
  pickOrderId,
  pickOrderStatus,
  mapOrderStatus,
  isDelivered,
  extractDeliveredItems,
} from "./yankeeMarket.js";
import {
  applyProviderSettings,
  getProviderProductSetting,
  listProviderProductSettings,
  saveProviderProductSetting as saveProviderSetting,
} from "./providerPricing.js";

db.exec(`
  CREATE TABLE IF NOT EXISTS provider_orders (
    id                TEXT PRIMARY KEY,
    reference         TEXT NOT NULL UNIQUE,
    user_id           TEXT NOT NULL,
    kind              TEXT NOT NULL,
    provider_id       TEXT NOT NULL,
    product_name      TEXT NOT NULL,
    product_group     TEXT NOT NULL DEFAULT '',
    quantity          INTEGER NOT NULL,
    unit_price        REAL NOT NULL,
    amount            REAL NOT NULL,
    status            TEXT NOT NULL DEFAULT 'processing',
    provider_status   TEXT NOT NULL DEFAULT '',
    provider_order_id TEXT NOT NULL DEFAULT '',
    payment_status    TEXT NOT NULL DEFAULT 'reserved',
    refund_reference  TEXT NOT NULL DEFAULT '',
    failure_code      TEXT NOT NULL DEFAULT '',
    failure_message   TEXT NOT NULL DEFAULT '',
    idempotency_key   TEXT NOT NULL,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_provider_orders_idem
    ON provider_orders(user_id, idempotency_key);

  CREATE INDEX IF NOT EXISTS idx_provider_orders_user
    ON provider_orders(user_id, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_provider_orders_status
    ON provider_orders(status, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_provider_orders_provider
    ON provider_orders(provider_order_id);
`);

const MAX_QUANTITY = 500;
const LOW_STOCK_THRESHOLD = 5;

/* ------------------------------------------------------------------- helpers */

function round2(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function newReference(kind) {
  const prefix = kind === MARKET_KINDS.TELEGRAM ? "PNT" : "PNA";
  return `${prefix}-${Date.now().toString(36).toUpperCase()}${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;
}

function kindOf(value) {
  const kind = String(value || "").toLowerCase();
  if (kind === MARKET_KINDS.ACCOUNT || kind === MARKET_KINDS.TELEGRAM)
    return kind;
  return "";
}

export function parseQuantity(value, min = 1, max = MAX_QUANTITY) {
  const raw = Number(value);
  if (!Number.isInteger(raw)) return null;
  if (raw < Math.max(1, min)) return null;
  if (raw > max) return null;
  return raw;
}

/* --------------------------------------------------------------- order shape */

/** Public status presentation. "processing" keeps the buyer waiting, not lied to. */
const STATUS_LABELS = {
  [ORDER_STATUSES.COMPLETED]: "Completed",
  [ORDER_STATUSES.PROCESSING]: "Processing",
  [ORDER_STATUSES.PENDING]: "Pending",
  [ORDER_STATUSES.FAILED]: "Failed",
  [ORDER_STATUSES.CANCELLED]: "Cancelled",
  [ORDER_STATUSES.REFUNDED]: "Refunded",
};

export function statusLabel(status) {
  return STATUS_LABELS[status] || "Processing";
}

function toOrder(row, { includeDelivery = false } = {}) {
  const order = {
    id: row.id,
    reference: row.reference,
    kind: row.kind,
    kindLabel: row.kind === MARKET_KINDS.TELEGRAM ? "Telegram" : "Account",
    productName: row.product_name,
    productGroup: row.product_group || "",
    quantity: Number(row.quantity),
    unitPrice: round2(row.unit_price),
    amount: round2(row.amount),
    status: row.status,
    statusLabel: statusLabel(row.status),
    paymentStatus: row.payment_status,
    refunded: row.payment_status === "refunded",
    failureCode: row.failure_code || "",
    failureMessage: row.failure_message || "",
    providerOrderId: row.provider_order_id || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (includeDelivery) {
    order.delivery =
      row.status === ORDER_STATUSES.COMPLETED
        ? safeDelivery(row.delivery)
        : null;
  }
  return order;
}

/** Stored delivery JSON -> array of delivered items. Never invents anything. */
function safeDelivery(value) {
  if (!value) return null;
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(parsed) && parsed.length ? parsed : null;
  } catch {
    return null;
  }
}

function getOrderRow(userId, id) {
  return db
    .prepare("SELECT * FROM provider_orders WHERE id = ? AND user_id = ?")
    .get(String(id), userId);
}

/* ----------------------------------------------------------------- catalogue */

/**
 * Live account catalogue, grouped by the provider's own product group.
 *
 * `providerPrice` is the provider's own figure (markup already included). `price`
 * is the Panda Number selling price from providerPricing.js, which the admin
 * controls and the purchase route re-reads before charging. With
 * `includeDisabled` the catalogue is the full admin view (disabled products and
 * their saved settings included); otherwise disabled products are left out so a
 * customer can never see or buy them.
 */
export async function listAccountCatalogue({
  signal,
  includeDisabled = false,
} = {}) {
  const services = await fetchAccountServices({ signal });
  const settings = listProviderProductSettings(MARKET_KINDS.ACCOUNT);
  const priced = services
    .map((service) => applyProviderSettings(service, settings.get(service.id)))
    .filter((service) => includeDisabled || service.enabled);
  const groups = new Map();
  priced.forEach((service) => {
    const key = service.category;
    const entry = groups.get(key) || {
      id: key,
      label: service.categoryLabel,
      count: 0,
      stock: 0,
    };
    entry.count += 1;
    entry.stock += service.stock;
    groups.set(key, entry);
  });
  return {
    kind: MARKET_KINDS.ACCOUNT,
    items: priced,
    services: priced,
    categories: [...groups.values()],
    min: priced.length ? Math.min(...priced.map((s) => s.min)) : 1,
  };
}

/**
 * Live Telegram catalogue.
 *
 * Ordinary Telegram numbers and wholesale/open Telegram accounts are split into
 * separate products (`product`) so the UI and order history never mix them.
 * Selling prices and visibility come from the same provider settings table as
 * accounts, so the admin Marketplace Products screen controls both families.
 */
export async function listTelegramCatalogue({
  signal,
  includeDisabled = false,
} = {}) {
  const rows = await fetchTelegramCategories({ signal });
  const settings = listProviderProductSettings(MARKET_KINDS.TELEGRAM);
  const categories = rows
    .map((category) =>
      applyProviderSettings(category, settings.get(category.id)),
    )
    .filter((category) => includeDisabled || category.enabled);
  const products = new Map();
  categories.forEach((category) => {
    const key = category.product;
    const entry = products.get(key) || {
      id: key,
      label: category.productLabel,
      count: 0,
      available: 0,
    };
    entry.count += 1;
    entry.available += category.available;
    products.set(key, entry);
  });
  return {
    kind: MARKET_KINDS.TELEGRAM,
    items: categories,
    categories,
    products: [...products.values()],
  };
}

function findAccountService(services, serviceId) {
  return services.find((item) => item.id === String(serviceId)) || null;
}

function findTelegramCategory(categories, categoryId) {
  return categories.find((item) => item.id === String(categoryId)) || null;
}

/* ------------------------------------------------------------------- refunds */

function refundReservation({ userId, order }) {
  try {
    const result = creditWallet({
      userId,
      amount: round2(order.amount),
      reason: LEDGER_REASONS.REFUND,
      reference: order.reference,
      metadata: {
        kind: "provider-refund",
        orderId: order.id,
        productName: order.product_name,
        providerId: order.provider_id,
        family: order.kind,
      },
    });
    db.prepare(
      `UPDATE provider_orders
          SET payment_status = 'refunded', refund_reference = ?,
              status = ?, updated_at = ?
        WHERE id = ?`,
    ).run(order.reference, ORDER_STATUSES.REFUNDED, nowIso(), order.id);
    return { refunded: true, balance: result.balance };
  } catch (error) {
    console.error(
      "[provider-orders] refund failed:",
      error?.message || error,
      "order",
      order?.reference,
    );
    db.prepare(
      "UPDATE provider_orders SET payment_status = 'refund_failed', updated_at = ? WHERE id = ?",
    ).run(nowIso(), order.id);
    return { refunded: false };
  }
}

/* ------------------------------------------------------------------ purchase */

function guardAmount(amount) {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ProviderError(
      409,
      "UNAVAILABLE",
      "This product has no valid price right now.",
    );
  }
}

/**
 * Buy accounts from the provider with the wallet.
 *
 * Returns `{ order, balance, replayed }`. A replayed idempotency key returns the
 * ORIGINAL order instead of charging again, and never calls the provider twice.
 */
export async function purchaseAccounts({
  userId,
  serviceId,
  quantity,
  idempotencyKey,
  signal,
}) {
  const key = String(idempotencyKey || "").trim();
  if (key.length < 8) {
    throw new ProviderError(
      400,
      "INVALID_INPUT",
      "A purchase needs an idempotency key.",
    );
  }

  const replay = db
    .prepare(
      "SELECT * FROM provider_orders WHERE user_id = ? AND idempotency_key = ?",
    )
    .get(userId, key);
  if (replay) {
    return {
      order: toOrder(replay, { includeDelivery: true }),
      balance: getUserById(userId)?.walletBalance ?? null,
      replayed: true,
    };
  }

  const catalogue = await listAccountCatalogue({ signal });
  const service = findAccountService(catalogue.services, serviceId);
  if (!service) {
    // Either the provider no longer lists it, or an administrator switched it
    // off. The user marketplace never shows a disabled product.
    throw new ProviderError(
      404,
      "INVALID_SERVICE",
      "That service is not available from the provider. Refresh the marketplace.",
    );
  }
  if (!service.enabled) {
    throw new ProviderError(
      409,
      "PRODUCT_DISABLED",
      "This product is not available right now. Please choose another one.",
    );
  }
  if (service.outOfStock || service.stock <= 0) {
    throw new ProviderError(
      409,
      "OUT_OF_STOCK",
      "This service just went out of stock. Refresh to see what is available.",
    );
  }
  const qty = parseQuantity(
    quantity,
    service.min,
    Math.min(service.max, service.stock, MAX_QUANTITY),
  );
  if (qty === null) {
    throw new ProviderError(
      400,
      "INVALID_QUANTITY",
      `Choose a quantity between ${service.min} and ${Math.min(service.max, service.stock, MAX_QUANTITY)} for this service.`,
    );
  }

  // The selling price is the admin's saved Panda Number price, re-read here from
  // the database - never a value the browser sent. A service that is enabled in
  // the store but has no saved price must still sell at the provider price.
  const setting = getProviderProductSetting(MARKET_KINDS.ACCOUNT, service.id);
  const unitPrice = round2(
    setting && Number(setting.price) > 0 ? setting.price : service.price,
  );
  guardAmount(unitPrice);
  const amount = round2(unitPrice * qty);

  const orderId = crypto.randomUUID();
  const reference = newReference(MARKET_KINDS.ACCOUNT);

  const debit = debitWallet({
    userId,
    amount,
    reason: LEDGER_REASONS.PURCHASE,
    reference,
    metadata: {
      kind: "provider-account",
      orderId,
      providerId: service.id,
      productName: service.name,
      quantity: qty,
    },
  });
  if (!debit?.ok) {
    throw new ProviderError(
      402,
      "INSUFFICIENT_FUNDS",
      "Your wallet balance is not enough for this purchase.",
    );
  }

  const now = nowIso();
  db.prepare(
    `INSERT INTO provider_orders
       (id, reference, user_id, kind, provider_id, product_name, product_group,
        quantity, unit_price, amount, status, provider_status,
        provider_order_id, payment_status, idempotency_key, created_at, updated_at)
     VALUES (@id, @reference, @userId, 'account', @providerId, @productName,
             @productGroup, @quantity, @unitPrice, @amount, 'processing', '',
             '', 'reserved', @key, @now, @now)`,
  ).run({
    id: orderId,
    reference,
    userId,
    providerId: service.id,
    productName: service.name,
    productGroup: service.group,
    quantity: qty,
    unitPrice,
    amount,
    key,
    now,
  });

  const row = getOrderRow(userId, orderId);
  let providerResponse;
  try {
    providerResponse = await placeAccountOrder({
      service: Number(service.id),
      quantity: qty,
      signal,
    });
  } catch (error) {
    const failure = normaliseProviderFailure(error);
    db.prepare(
      `UPDATE provider_orders
          SET status = 'failed', failure_code = ?, failure_message = ?, updated_at = ?
        WHERE id = ?`,
    ).run(failure.code, failure.message, nowIso(), orderId);
    const refund = refundReservation({ userId, order: row });
    throw new ProviderError(
      failure.status,
      failure.code,
      refund.refunded
        ? `${failure.message} Your wallet was refunded.`
        : `${failure.message} The refund is pending - contact support with reference ${reference}.`,
    );
  }

  const providerOrderId = pickOrderId(providerResponse);
  const providerStatus = pickOrderStatus(providerResponse);
  const status = isDelivered(providerResponse)
    ? ORDER_STATUSES.COMPLETED
    : mapOrderStatus(providerStatus || "PROCESSING");
  const delivery = isDelivered(providerResponse)
    ? extractDeliveredItems(providerResponse)
    : null;

  db.prepare(
    `UPDATE provider_orders
        SET status = ?, provider_status = ?, provider_order_id = ?, delivery = ?,
            updated_at = ?
      WHERE id = ?`,
  ).run(
    status,
    providerStatus,
    providerOrderId,
    delivery ? JSON.stringify(delivery) : null,
    nowIso(),
    orderId,
  );

  const saved = getOrderRow(userId, orderId);
  return {
    order: toOrder(saved, { includeDelivery: true }),
    balance: debit.balance,
    replayed: false,
  };
}

/**
 * Buy Telegram products (numbers or wholesale/open accounts) with the wallet.
 *
 * The provider's category id is the only product identifier sent. Normal
 * Telegram numbers and wholesale accounts are separate categories and separate
 * local order rows with their own product group - they never share a bucket.
 */
export async function purchaseTelegram({
  userId,
  categoryId,
  quantity,
  idempotencyKey,
  signal,
}) {
  const key = String(idempotencyKey || "").trim();
  if (key.length < 8) {
    throw new ProviderError(
      400,
      "INVALID_INPUT",
      "A purchase needs an idempotency key.",
    );
  }

  const replay = db
    .prepare(
      "SELECT * FROM provider_orders WHERE user_id = ? AND idempotency_key = ?",
    )
    .get(userId, key);
  if (replay) {
    return {
      order: toOrder(replay, { includeDelivery: true }),
      balance: getUserById(userId)?.walletBalance ?? null,
      replayed: true,
    };
  }

  const catalogue = await listTelegramCatalogue({ signal });
  const category = findTelegramCategory(catalogue.categories, categoryId);
  if (!category) {
    throw new ProviderError(
      404,
      "INVALID_CATEGORY",
      "That Telegram category is not available from the provider. Refresh the marketplace.",
    );
  }
  if (!category.enabled) {
    throw new ProviderError(
      409,
      "PRODUCT_DISABLED",
      "This Telegram product is not available right now. Please choose another one.",
    );
  }
  const qty = parseQuantity(
    quantity,
    1,
    Math.max(1, Math.min(category.available, MAX_QUANTITY)),
  );
  if (category.available <= 0) {
    throw new ProviderError(
      409,
      "OUT_OF_STOCK",
      "This Telegram product is out of stock right now.",
    );
  }
  if (qty === null) {
    throw new ProviderError(
      400,
      "INVALID_QUANTITY",
      `Choose a quantity between 1 and ${Math.min(category.available, MAX_QUANTITY)} for this product.`,
    );
  }

  // Selling price comes from the saved admin setting (re-read here), not the
  // browser and not a stale catalogue copy.
  const setting = getProviderProductSetting(MARKET_KINDS.TELEGRAM, category.id);
  const unitPrice = round2(
    setting && Number(setting.price) > 0 ? setting.price : category.price,
  );
  guardAmount(unitPrice);
  const amount = round2(unitPrice * qty);

  const orderId = crypto.randomUUID();
  const reference = newReference(MARKET_KINDS.TELEGRAM);

  const debit = debitWallet({
    userId,
    amount,
    reason: LEDGER_REASONS.PURCHASE,
    reference,
    metadata: {
      kind: "provider-telegram",
      orderId,
      providerId: category.id,
      productName: category.label,
      productGroup: category.productLabel,
      quantity: qty,
    },
  });
  if (!debit?.ok) {
    throw new ProviderError(
      402,
      "INSUFFICIENT_FUNDS",
      "Your wallet balance is not enough for this purchase.",
    );
  }

  const now = nowIso();
  db.prepare(
    `INSERT INTO provider_orders
       (id, reference, user_id, kind, provider_id, product_name, product_group,
        quantity, unit_price, amount, status, provider_status,
        provider_order_id, payment_status, idempotency_key, created_at, updated_at)
     VALUES (@id, @reference, @userId, 'telegram', @providerId, @productName,
             @productGroup, @quantity, @unitPrice, @amount, 'processing', '',
             '', 'reserved', @key, @now, @now)`,
  ).run({
    id: orderId,
    reference,
    userId,
    providerId: category.id,
    productName: category.label,
    productGroup: category.productLabel,
    quantity: qty,
    unitPrice,
    amount,
    key,
    now,
  });

  const row = getOrderRow(userId, orderId);
  let providerResponse;
  try {
    providerResponse = await placeTelegramOrder({
      categoryId: category.id,
      qty,
      signal,
    });
  } catch (error) {
    const failure = normaliseProviderFailure(error);
    db.prepare(
      `UPDATE provider_orders
          SET status = 'failed', failure_code = ?, failure_message = ?, updated_at = ?
        WHERE id = ?`,
    ).run(failure.code, failure.message, nowIso(), orderId);
    const refund = refundReservation({ userId, order: row });
    throw new ProviderError(
      failure.status,
      failure.code,
      refund.refunded
        ? `${failure.message} Your wallet was refunded.`
        : `${failure.message} The refund is pending - contact support with reference ${reference}.`,
    );
  }

  const providerOrderId = pickOrderId(providerResponse);
  const providerStatus = pickOrderStatus(providerResponse);
  const delivered = isDelivered(providerResponse);
  const status = delivered
    ? ORDER_STATUSES.COMPLETED
    : mapOrderStatus(providerStatus || "PROCESSING");
  const delivery = delivered ? extractDeliveredItems(providerResponse) : null;

  db.prepare(
    `UPDATE provider_orders
        SET status = ?, provider_status = ?, provider_order_id = ?, delivery = ?,
            updated_at = ?
      WHERE id = ?`,
  ).run(
    status,
    providerStatus,
    providerOrderId,
    delivery ? JSON.stringify(delivery) : null,
    nowIso(),
    orderId,
  );

  const saved = getOrderRow(userId, orderId);
  return {
    order: toOrder(saved, { includeDelivery: true }),
    balance: debit.balance,
    replayed: false,
  };
}

function normaliseProviderFailure(error) {
  if (error instanceof ProviderError) {
    return {
      status: error.status,
      code: error.code,
      message: error.message,
    };
  }
  return {
    status: 502,
    code: "PROVIDER_ERROR",
    message: "The provider could not complete this order.",
  };
}

/* --------------------------------------------------------------- status refresh */

/**
 * Refresh one order from the provider for its OWNER.
 *
 * Uses the targeted order endpoint (`GET /accounts/orders/{id}`). When no
 * provider order id was captured yet, the account order list is searched for a
 * matching id: this endpoint is the one the provider documents for this flow.
 *
 * A provider order that ends up failed/cancelled triggers the SAME refund as a
 * failed placement, so a buyer is never charged for a rejected order.
 */
export async function refreshOrder({ userId, orderId, signal }) {
  const row = getOrderRow(userId, orderId);
  if (!row) {
    throw new ProviderError(404, "NOT_FOUND", "That order could not be found.");
  }
  if (row.status === ORDER_STATUSES.COMPLETED) {
    return { order: toOrder(row, { includeDelivery: true }), changed: false };
  }
  if (row.payment_status === "refunded") {
    return { order: toOrder(row, { includeDelivery: true }), changed: false };
  }

  let providerOrder = null;
  try {
    if (row.kind === MARKET_KINDS.TELEGRAM) {
      // No per-order Telegram endpoint is documented: search the provider list
      // for this order id, and leave the row untouched if it is not there.
      const list = await fetchProviderTelegramOrders({ signal });
      providerOrder =
        list.find((item) => pickOrderId(item) === row.provider_order_id) ||
        (row.provider_order_id
          ? null
          : list.find((item) => pickOrderId(item) === row.id)) ||
        null;
    } else if (row.provider_order_id) {
      providerOrder = await fetchProviderAccountOrder(row.provider_order_id, {
        signal,
      });
    }
  } catch (error) {
    // A provider hiccup must not alter the local order - report it as a real
    // failure of the refresh, not as a status change.
    if (error instanceof ProviderError) throw error;
    throw new ProviderError(
      502,
      "PROVIDER_ERROR",
      "The order status could not be refreshed right now. Please try again.",
    );
  }

  if (!providerOrder) {
    return { order: toOrder(row, { includeDelivery: true }), changed: false };
  }

  const providerStatus = pickOrderStatus(providerOrder);
  const delivered = isDelivered(providerOrder);
  const nextStatus = delivered
    ? ORDER_STATUSES.COMPLETED
    : mapOrderStatus(providerStatus);

  if (nextStatus === row.status && delivered === Boolean(row.delivery)) {
    return { order: toOrder(row, { includeDelivery: true }), changed: false };
  }

  if (
    nextStatus === ORDER_STATUSES.FAILED ||
    nextStatus === ORDER_STATUSES.CANCELLED
  ) {
    const refund = refundReservation({ userId, order: row });
    const failedRow = getOrderRow(userId, orderId);
    return {
      order: toOrder(failedRow, { includeDelivery: true }),
      changed: true,
      refunded: refund.refunded,
    };
  }

  const delivery = delivered
    ? JSON.stringify(extractDeliveredItems(providerOrder))
    : row.delivery || null;
  db.prepare(
    `UPDATE provider_orders
        SET status = ?, provider_status = ?, provider_order_id = ?, delivery = ?,
            updated_at = ?
      WHERE id = ?`,
  ).run(
    nextStatus,
    providerStatus,
    pickOrderId(providerOrder) || row.provider_order_id,
    delivery,
    nowIso(),
    orderId,
  );
  return {
    order: toOrder(getOrderRow(userId, orderId), { includeDelivery: true }),
    changed: true,
  };
}

/* ---------------------------------------------------------------- reads (user) */

/** One buyer's own orders. `kind` filters accounts vs Telegram. */
export function listOrdersForUser(
  userId,
  { kind = "", limit = 100, offset = 0 } = {},
) {
  const family = kindOf(kind);
  const where = family ? "WHERE user_id = ? AND kind = ?" : "WHERE user_id = ?";
  const params = family ? [userId, family] : [userId];
  const total = db
    .prepare(`SELECT COUNT(*) AS n FROM provider_orders ${where}`)
    .get(...params).n;
  const rows = db
    .prepare(
      `SELECT * FROM provider_orders ${where}
        ORDER BY created_at DESC, rowid DESC
        LIMIT ? OFFSET ?`,
    )
    .all(
      ...params,
      Math.min(Math.max(Number(limit) || 100, 1), 300),
      Math.max(Number(offset) || 0, 0),
    );
  return {
    total,
    items: rows.map((row) => toOrder(row, { includeDelivery: true })),
  };
}

/** One order, for its owner only. Someone else's id answers 404. */
export function getOrderForUser(userId, orderId) {
  const row = getOrderRow(userId, orderId);
  if (!row) {
    throw new ProviderError(404, "NOT_FOUND", "That order could not be found.");
  }
  return toOrder(row, { includeDelivery: true });
}

/* ------------------------------------------------------------------ reads (admin) */

/**
 * Provider-wide order history for the admin console.
 *
 * This list is the provider's own account history (every customer of the
 * provider), so it is ADMIN-ONLY and is clearly labelled as such. It is used to
 * show pending/failed/successful activity that may not be attributable to a
 * Panda Number user yet.
 */
export async function listProviderOrdersForAdmin({ kind, signal } = {}) {
  const family = kindOf(kind);
  if (!family) {
    const [accounts, telegram] = await Promise.all([
      fetchProviderAccountOrders({ signal }),
      fetchProviderTelegramOrders({ signal }),
    ]);
    return [
      ...accounts.map((order) => ({ ...order, kind: MARKET_KINDS.ACCOUNT })),
      ...telegram.map((order) => ({ ...order, kind: MARKET_KINDS.TELEGRAM })),
    ];
  }
  const list =
    family === MARKET_KINDS.TELEGRAM
      ? await fetchProviderTelegramOrders({ signal })
      : await fetchProviderAccountOrders({ signal });
  return list.map((order) => ({ ...order, kind: family }));
}

/** Local orders of every Panda Number customer, for the admin console. */
export function listAllOrdersForAdmin({
  kind = "",
  status = "",
  search = "",
  limit = 50,
  offset = 0,
} = {}) {
  const where = [];
  const params = {};
  const family = kindOf(kind);
  if (family) {
    where.push("o.kind = @kind");
    params.kind = family;
  }
  if (Object.values(ORDER_STATUSES).includes(status)) {
    where.push("o.status = @status");
    params.status = status;
  }
  const q = String(search || "").trim();
  if (q) {
    where.push(
      "(o.reference LIKE @q ESCAPE '\\' OR o.product_name LIKE @q ESCAPE '\\' OR o.provider_order_id LIKE @q ESCAPE '\\' OR u.email LIKE @q ESCAPE '\\' OR u.name LIKE @q ESCAPE '\\')",
    );
    params.q = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = db
    .prepare(
      `SELECT COUNT(*) AS n FROM provider_orders o LEFT JOIN users u ON u.id = o.user_id ${clause}`,
    )
    .get(params).n;
  const rows = db
    .prepare(
      `SELECT o.*, u.name AS user_name, u.email AS user_email
         FROM provider_orders o LEFT JOIN users u ON u.id = o.user_id
        ${clause}
        ORDER BY o.created_at DESC, o.rowid DESC
        LIMIT ? OFFSET ?`,
    )
    .all(
      params,
      Math.min(Math.max(Number(limit) || 50, 1), 200),
      Math.max(Number(offset) || 0, 0),
    );

  const items = rows.map((row) => ({
    ...toOrder(row, { includeDelivery: true }),
    buyerName: row.user_name || "Customer",
    buyerEmail: row.user_email || "",
    providerStatus: row.provider_status,
    delivery: safeDelivery(row.delivery),
  }));

  const summary = {
    total,
    completed: 0,
    processing: 0,
    pending: 0,
    failed: 0,
    cancelled: 0,
    refunded: 0,
    revenue: 0,
  };
  const counts = db
    .prepare(
      `SELECT status, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount
         FROM provider_orders GROUP BY status`,
    )
    .all();
  counts.forEach((entry) => {
    if (entry.status in summary) summary[entry.status] = entry.n;
    if (entry.status === ORDER_STATUSES.COMPLETED)
      summary.revenue = round2(entry.amount);
  });
  return { total, items, summary };
}

/* ------------------------------------------------- admin catalogue + pricing */

/**
 * The full product inventory the admin sees: every live provider product with
 * its provider price, Panda Number selling price, markup and on/off state,
 * grouped by application (account services) or product type (Telegram).
 *
 * This is the SAME catalogue the user marketplace reads (see
 * listAccountCatalogue / listTelegramCatalogue) - there is no second inventory.
 */
export async function listAdminProviderCatalogue({ signal } = {}) {
  const [accounts, telegram] = await Promise.all([
    listAccountCatalogue({ signal, includeDisabled: true }),
    listTelegramCatalogue({ signal, includeDisabled: true }),
  ]);

  const applicationGroups = new Map();
  accounts.services.forEach((service) => {
    const entry = applicationGroups.get(service.category) || {
      id: service.category,
      label: service.categoryLabel,
      count: 0,
      enabled: 0,
      stock: 0,
    };
    entry.count += 1;
    if (service.enabled) entry.enabled += 1;
    entry.stock += service.stock;
    applicationGroups.set(service.category, entry);
  });

  return {
    accounts,
    telegram,
    applications: [...applicationGroups.values()],
    summary: {
      accountProducts: accounts.services.length,
      accountEnabled: accounts.services.filter((s) => s.enabled).length,
      telegramProducts: telegram.categories.length,
      telegramEnabled: telegram.categories.filter((c) => c.enabled).length,
    },
  };
}

/**
 * Save the Panda Number selling price and/or visibility for ONE provider
 * product (account service or Telegram category).
 *
 * The provider price is read from the LIVE catalogue so the result is reported
 * against the real figure; a wrong id answers 404 and an invalid price 400.
 * The provider's own prices are never written here.
 */
export async function saveAdminProviderProduct({
  kind,
  providerId,
  enabled,
  markupPercent,
  price,
  updatedBy = "",
  signal,
}) {
  const family = kindOf(kind);
  if (!family) {
    throw new ProviderError(
      400,
      "INVALID_INPUT",
      "Choose whether this is an account or a Telegram product.",
    );
  }
  const target = findProductInCatalogue(family, providerId, signal);
  const item = await target;
  if (!item) {
    throw new ProviderError(
      404,
      "NOT_FOUND",
      "That product is not in the provider catalogue any more.",
    );
  }

  let saved;
  try {
    saved = saveProviderSetting({
      kind: family,
      providerId: item.id,
      providerPrice: item.providerPrice ?? item.price,
      enabled,
      markupPercent,
      price,
      updatedBy,
    });
  } catch (error) {
    throw new ProviderError(
      400,
      "INVALID_PRICE",
      error?.message || "Invalid price.",
    );
  }

  const refreshed = applyProviderSettings(item, saved.setting);
  return { product: refreshed, setting: saved.setting };
}

async function findProductInCatalogue(kind, providerId, signal) {
  const id = String(providerId || "").trim();
  if (kind === MARKET_KINDS.TELEGRAM) {
    const catalogue = await listTelegramCatalogue({
      includeDisabled: true,
      signal,
    });
    return findTelegramCategory(catalogue.categories, id);
  }
  const catalogue = await listAccountCatalogue({
    includeDisabled: true,
    signal,
  });
  return findAccountService(catalogue.services, id);
}

/* ------------------------------------------------------------ schema additions */

/**
 * `delivery` and `provider_status` are added to an EXISTING provider_orders table
 * (deployments created before this migration) without touching any other table.
 */
(function ensureColumns() {
  const columns = db
    .prepare("PRAGMA table_info(provider_orders)")
    .all()
    .map((c) => c.name);
  if (!columns.includes("delivery")) {
    db.exec("ALTER TABLE provider_orders ADD COLUMN delivery TEXT");
  }
})();

export { ORDER_STATUSES, LOW_STOCK_THRESHOLD };
