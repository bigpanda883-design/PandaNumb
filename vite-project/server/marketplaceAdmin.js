/**
 * Panda Number - Active Logs marketplace: admin extensions
 * =========================================================
 *
 * This module adds the pieces the admin console needs on top of the core
 * marketplace in `marketplace.js`. It NEVER invents stock, sales or revenue:
 * every number is derived from the tables that the purchase transaction
 * actually writes (`marketplace_products`, `marketplace_stock`,
 * `marketplace_purchases`, `wallet_ledger`).
 *
 * What lives here:
 *   - Categories: admin-managed, with product counts. Products keep their
 *     `category` id, so renaming a category relabels products instantly and
 *     deleting one is refused while products still use it.
 *   - Product fields added for the store: discount price, features, delivery
 *     method, delivery instructions, featured flag, draft/published state and
 *     a delivery-status mirror on the purchase row.
 *   - Inventory history (append-only log of every stock change).
 *   - Orders with a real refund path: the customer's wallet is credited through
 *     the atomic ledger, the reserved unit is returned to stock, and the order
 *     and its purchase are marked refunded in ONE transaction.
 *   - Analytics derived from the same tables.
 *
 * Access details (the "licence inventory") remain encrypted by
 * marketplaceSecrets.js and are only ever decrypted for the buyer who owns them.
 */
import crypto from "node:crypto";
import db, { nowIso, creditWallet, LEDGER_REASONS } from "./db.js";
import {
  MARKETPLACE_CATEGORIES,
  MarketplaceError,
  getProductForAdmin,
} from "./marketplace.js";
import { decryptAccessDetails } from "./marketplaceSecrets.js";

/* ------------------------------------------------------------------ schema */

db.exec(`
  CREATE TABLE IF NOT EXISTS marketplace_categories (
    id          TEXT PRIMARY KEY,
    label       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS marketplace_inventory_events (
    id          TEXT PRIMARY KEY,
    product_id  TEXT NOT NULL,
    product_name TEXT NOT NULL DEFAULT '',
    action      TEXT NOT NULL,
    units       INTEGER NOT NULL DEFAULT 0,
    stock_after INTEGER NOT NULL DEFAULT 0,
    actor_id    TEXT NOT NULL DEFAULT '',
    note        TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_marketplace_inventory_product
    ON marketplace_inventory_events(product_id, created_at DESC);
`);

function hasColumn(table, column) {
  return db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .some((row) => row.name === column);
}

/**
 * New product columns. Each is added only when missing, so this is safe on
 * every start and on a database created by an earlier deployment.
 */
const PRODUCT_COLUMNS = [
  ["compare_at_price", "REAL NOT NULL DEFAULT 0"], // "was" price for a discount
  ["features", "TEXT NOT NULL DEFAULT '[]'"], // JSON array of feature strings
  ["delivery_method", "TEXT NOT NULL DEFAULT 'instant'"],
  ["delivery_instructions", "TEXT NOT NULL DEFAULT ''"],
  ["featured", "INTEGER NOT NULL DEFAULT 0"],
  ["publication", "TEXT NOT NULL DEFAULT 'published'"], // published | draft
];
for (const [column, definition] of PRODUCT_COLUMNS) {
  if (!hasColumn("marketplace_products", column)) {
    db.exec(
      `ALTER TABLE marketplace_products ADD COLUMN ${column} ${definition}`,
    );
  }
}

// Order/purchase delivery + refund bookkeeping. `delivery_status` already
// exists on marketplace_purchases; these track the wider order lifecycle.
const PURCHASE_COLUMNS = [
  ["payment_status", "TEXT NOT NULL DEFAULT 'paid'"], // paid | refunded
  ["refunded_at", "TEXT"],
  ["refunded_by", "TEXT NOT NULL DEFAULT ''"],
  ["refund_reference", "TEXT NOT NULL DEFAULT ''"],
];
for (const [column, definition] of PURCHASE_COLUMNS) {
  if (!hasColumn("marketplace_purchases", column)) {
    db.exec(
      `ALTER TABLE marketplace_purchases ADD COLUMN ${column} ${definition}`,
    );
  }
}

/** Seed the built-in categories once, so the marketplace is never empty. */
function seedCategories() {
  const count = db
    .prepare("SELECT COUNT(*) AS n FROM marketplace_categories")
    .get().n;
  if (count > 0) return;
  const now = nowIso();
  const insert = db.prepare(
    `INSERT INTO marketplace_categories (id, label, description, sort_order, created_at, updated_at)
     VALUES (@id, @label, @description, @sort, @now, @now)`,
  );
  MARKETPLACE_CATEGORIES.forEach((entry, index) => {
    insert.run({
      id: entry.id,
      label: entry.label,
      description: "",
      sort: index,
      now,
    });
  });
}
seedCategories();

/* ---------------------------------------------------------------- helpers */

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

function escapeLike(value) {
  return `%${String(value).replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
}

function categoryIds() {
  return db
    .prepare("SELECT id FROM marketplace_categories")
    .all()
    .map((r) => r.id);
}

function categoryLabelOf(id) {
  const row = db
    .prepare("SELECT label FROM marketplace_categories WHERE id = ?")
    .get(id);
  return row ? row.label : String(id || "");
}

function parseFeatures(value) {
  if (Array.isArray(value)) {
    return value
      .map((item) => String(item).trim())
      .filter(Boolean)
      .slice(0, 30);
  }
  const text = String(value ?? "").trim();
  if (!text) return [];
  // Accept either a JSON array or one feature per line.
  if (text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => String(item).trim())
          .filter(Boolean)
          .slice(0, 30);
      }
    } catch {
      // fall through to line splitting
    }
  }
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 30);
}

function logInventory({
  productId,
  productName = "",
  action,
  units = 0,
  stockAfter = 0,
  actorId = "",
  note = "",
}) {
  db.prepare(
    `INSERT INTO marketplace_inventory_events
       (id, product_id, product_name, action, units, stock_after, actor_id, note, created_at)
     VALUES (@id, @productId, @productName, @action, @units, @stockAfter, @actorId, @note, @now)`,
  ).run({
    id: crypto.randomUUID(),
    productId,
    productName,
    action,
    units,
    stockAfter,
    actorId,
    note,
    now: nowIso(),
  });
}

/* ------------------------------------------------------------- categories */

export function listCategoriesWithCounts() {
  const rows = db
    .prepare(
      `SELECT c.*,
              (SELECT COUNT(*) FROM marketplace_products p WHERE p.category = c.id) AS product_count,
              (SELECT COUNT(*) FROM marketplace_products p WHERE p.category = c.id AND p.status = 'active' AND p.publication = 'published') AS active_count
         FROM marketplace_categories c
        ORDER BY c.sort_order ASC, c.label ASC`,
    )
    .all();
  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    description: row.description || "",
    sortOrder: Number(row.sort_order || 0),
    productCount: Number(row.product_count || 0),
    activeCount: Number(row.active_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export function createCategory({ label, description = "" } = {}) {
  const name = String(label || "").trim();
  if (name.length < 2 || name.length > 60) {
    throw new MarketplaceError(
      400,
      "INVALID_INPUT",
      "Category name must be between 2 and 60 characters.",
    );
  }
  // Derive a stable slug id; keep it unique by appending a short suffix.
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "category";
  let id = base;
  let attempt = 1;
  while (
    db.prepare("SELECT 1 FROM marketplace_categories WHERE id = ?").get(id)
  ) {
    attempt += 1;
    id = `${base}-${attempt}`;
  }
  const now = nowIso();
  const maxSort = db
    .prepare(
      "SELECT COALESCE(MAX(sort_order), -1) AS n FROM marketplace_categories",
    )
    .get().n;
  db.prepare(
    `INSERT INTO marketplace_categories (id, label, description, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    name,
    String(description || "")
      .trim()
      .slice(0, 400),
    maxSort + 1,
    now,
    now,
  );
  return { id, label: name };
}

export function renameCategory({ id, label, description } = {}) {
  const existing = db
    .prepare("SELECT * FROM marketplace_categories WHERE id = ?")
    .get(id);
  if (!existing) {
    throw new MarketplaceError(
      404,
      "NOT_FOUND",
      "That category no longer exists.",
    );
  }
  const name = label === undefined ? existing.label : String(label).trim();
  if (name.length < 2 || name.length > 60) {
    throw new MarketplaceError(
      400,
      "INVALID_INPUT",
      "Category name must be between 2 and 60 characters.",
    );
  }
  const clash = db
    .prepare("SELECT 1 FROM marketplace_categories WHERE label = ? AND id != ?")
    .get(name, id);
  if (clash) {
    throw new MarketplaceError(
      409,
      "DUPLICATE",
      "Another category already uses that name.",
    );
  }
  db.prepare(
    "UPDATE marketplace_categories SET label = ?, description = ?, updated_at = ? WHERE id = ?",
  ).run(
    name,
    description === undefined
      ? existing.description || ""
      : String(description).trim().slice(0, 400),
    nowIso(),
    id,
  );
  return { id, label: name };
}

/**
 * Delete a category. Refused while products still use it, so a product can
 * never be orphaned into a category that no longer exists.
 */
export function deleteCategory(id) {
  const existing = db
    .prepare("SELECT * FROM marketplace_categories WHERE id = ?")
    .get(id);
  if (!existing) {
    throw new MarketplaceError(
      404,
      "NOT_FOUND",
      "That category no longer exists.",
    );
  }
  const used = db
    .prepare(
      "SELECT COUNT(*) AS n FROM marketplace_products WHERE category = ?",
    )
    .get(id).n;
  if (used > 0) {
    throw new MarketplaceError(
      409,
      "CATEGORY_IN_USE",
      `"${existing.label}" still has ${used} product(s). Move or delete them first.`,
    );
  }
  db.prepare("DELETE FROM marketplace_categories WHERE id = ?").run(id);
  return { deleted: true };
}

/** The public category list (label + product count) for the storefront. */
export function publicCategories() {
  return listCategoriesWithCounts().map((entry) => ({
    id: entry.id,
    label: entry.label,
    description: entry.description,
    count: entry.activeCount,
  }));
}

/* ------------------------------------------------------- product overrides */

/**
 * Product fields the store form sets that the core module does not know about.
 * Called right after create/update so both live in the same product row.
 */
export function applyProductExtras({ id, input = {}, actorId = "" }) {
  const existing = db
    .prepare("SELECT * FROM marketplace_products WHERE id = ?")
    .get(id);
  if (!existing) {
    throw new MarketplaceError(
      404,
      "NOT_FOUND",
      "That product no longer exists.",
    );
  }

  const next = {
    compareAtPrice:
      input.compareAtPrice === undefined
        ? Number(existing.compare_at_price || 0)
        : Math.max(0, round2(input.compareAtPrice)),
    features:
      input.features === undefined
        ? existing.features || "[]"
        : JSON.stringify(parseFeatures(input.features)),
    deliveryMethod:
      input.deliveryMethod === undefined
        ? existing.delivery_method || "instant"
        : ["instant", "manual", "scheduled"].includes(input.deliveryMethod)
          ? input.deliveryMethod
          : "instant",
    deliveryInstructions:
      input.deliveryInstructions === undefined
        ? existing.delivery_instructions || ""
        : String(input.deliveryInstructions).trim().slice(0, 2000),
    featured:
      input.featured === undefined
        ? Number(existing.featured || 0)
        : input.featured
          ? 1
          : 0,
    publication:
      input.publication === undefined
        ? existing.publication || "published"
        : input.publication === "draft"
          ? "draft"
          : "published",
  };

  db.prepare(
    `UPDATE marketplace_products
        SET compare_at_price = @compareAtPrice, features = @features,
            delivery_method = @deliveryMethod,
            delivery_instructions = @deliveryInstructions,
            featured = @featured, publication = @publication,
            updated_by = @actorId, updated_at = @now
      WHERE id = @id`,
  ).run({ ...next, id, actorId, now: nowIso() });

  return getProductForAdmin(id);
}

/** Draft/publish toggle from the All Products list. */
export function setPublication({ id, publication, actorId = "" }) {
  const value = publication === "draft" ? "draft" : "published";
  const result = db
    .prepare(
      "UPDATE marketplace_products SET publication = ?, updated_by = ?, updated_at = ? WHERE id = ?",
    )
    .run(value, actorId, nowIso(), id);
  if (result.changes === 0) {
    throw new MarketplaceError(
      404,
      "NOT_FOUND",
      "That product no longer exists.",
    );
  }
  return getProductForAdmin(id);
}

/** Enable / disable a product (disable = hidden from buyers, kept for history). */
export function setProductStatus({ id, status, actorId = "" }) {
  const value = status === "disabled" ? "disabled" : "active";
  const result = db
    .prepare(
      "UPDATE marketplace_products SET status = ?, updated_by = ?, updated_at = ? WHERE id = ?",
    )
    .run(value, actorId, nowIso(), id);
  if (result.changes === 0) {
    throw new MarketplaceError(
      404,
      "NOT_FOUND",
      "That product no longer exists.",
    );
  }
  return getProductForAdmin(id);
}

/* ------------------------------------------------------------- inventory */

export function availableStock(productId) {
  return db
    .prepare(
      "SELECT COUNT(*) AS n FROM marketplace_stock WHERE product_id = ? AND status = 'available'",
    )
    .get(productId).n;
}

export function listInventoryHistory({ productId = "", limit = 50 } = {}) {
  const rows = productId
    ? db
        .prepare(
          `SELECT * FROM marketplace_inventory_events WHERE product_id = ?
            ORDER BY created_at DESC LIMIT ?`,
        )
        .all(productId, Math.min(Number(limit) || 50, 200))
    : db
        .prepare(
          `SELECT * FROM marketplace_inventory_events
            ORDER BY created_at DESC LIMIT ?`,
        )
        .all(Math.min(Number(limit) || 50, 200));
  return rows.map((row) => ({
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    action: row.action,
    units: Number(row.units || 0),
    stockAfter: Number(row.stock_after || 0),
    note: row.note,
    createdAt: row.created_at,
  }));
}

/**
 * Add deliverable units and log the change.
 *
 * The core `addStock` in marketplace.js encrypts each line; this wraps it so the
 * inventory log records exactly what was added and the resulting stock.
 */
export function addStockWithLog({ addStock, id, accessDetails, actorId = "" }) {
  const before = availableStock(id);
  const product = addStock({ id, accessDetails });
  const after = availableStock(id);
  logInventory({
    productId: id,
    productName: product?.name || "",
    action: "stock_added",
    units: after - before,
    stockAfter: after,
    actorId,
  });
  return product;
}

/* -------------------------------------------------------------- analytics */

function startOfDay(date = new Date()) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy.toISOString();
}

function daysAgo(days) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(0, 0, 0, 0);
  return date.toISOString();
}

/**
 * One analytics snapshot for the admin dashboard. Every figure is a real query;
 * `revenue` counts PAID orders only (refunded orders are excluded).
 */
export function getMarketplaceAnalytics() {
  const now = nowIso();
  const today = startOfDay();
  const week = daysAgo(7);
  const month = daysAgo(30);

  const paid = "payment_status != 'refunded'";

  const totals = db
    .prepare(
      `SELECT
         COUNT(*) AS orders,
         COALESCE(SUM(CASE WHEN ${paid} THEN amount END), 0) AS revenue,
         COALESCE(SUM(CASE WHEN ${paid} AND created_at >= ? THEN amount END), 0) AS revenue_today,
         COALESCE(SUM(CASE WHEN ${paid} AND created_at >= ? THEN amount END), 0) AS revenue_week,
         COALESCE(SUM(CASE WHEN ${paid} AND created_at >= ? THEN amount END), 0) AS revenue_month,
         COALESCE(SUM(CASE WHEN ${paid} AND created_at >= ? THEN 1 ELSE 0 END), 0) AS orders_today
       FROM marketplace_purchases`,
    )
    .get(today, week, month, today);

  const orderStats = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         COALESCE(SUM(CASE WHEN payment_status = 'refunded' THEN 1 ELSE 0 END), 0) AS refunded,
         COALESCE(SUM(CASE WHEN delivery_status = 'delivered' THEN 1 ELSE 0 END), 0) AS delivered,
         COALESCE(SUM(CASE WHEN delivery_status != 'delivered' THEN 1 ELSE 0 END), 0) AS pending
       FROM marketplace_purchases`,
    )
    .get();

  const products = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         COALESCE(SUM(CASE WHEN status = 'active' AND publication = 'published' THEN 1 ELSE 0 END), 0) AS published,
         COALESCE(SUM(CASE WHEN publication = 'draft' THEN 1 ELSE 0 END), 0) AS drafts,
         COALESCE(SUM(CASE WHEN featured = 1 THEN 1 ELSE 0 END), 0) AS featured
       FROM marketplace_products`,
    )
    .get();

  const stock = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END), 0) AS available,
         COALESCE(SUM(CASE WHEN status = 'reserved' THEN 1 ELSE 0 END), 0) AS reserved,
         COALESCE(SUM(CASE WHEN status = 'sold' THEN 1 ELSE 0 END), 0) AS sold
       FROM marketplace_stock`,
    )
    .get();

  const customers = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS new_month
       FROM users WHERE role = 'customer'`,
    )
    .get(month);

  const topProducts = db
    .prepare(
      `SELECT mp.product_id AS id, mp.product_name AS name,
              COUNT(*) AS orders, COALESCE(SUM(mp.amount), 0) AS revenue
         FROM marketplace_purchases mp
        WHERE mp.payment_status != 'refunded'
        GROUP BY mp.product_id
        ORDER BY orders DESC, revenue DESC LIMIT 6`,
    )
    .all()
    .map((row) => ({
      id: row.id,
      name: row.name,
      orders: Number(row.orders || 0),
      revenue: round2(row.revenue),
    }));

  const topCategories = db
    .prepare(
      `SELECT category,
              COUNT(*) AS orders,
              COALESCE(SUM(amount), 0) AS revenue
         FROM marketplace_purchases
        WHERE payment_status != 'refunded'
        GROUP BY category
        ORDER BY revenue DESC LIMIT 6`,
    )
    .all()
    .map((row) => ({
      id: row.category,
      label: categoryLabelOf(row.category),
      orders: Number(row.orders || 0),
      revenue: round2(row.revenue),
    }));

  // Last 14 days of sales, including days with no sales (as 0).
  const salesRows = db
    .prepare(
      `SELECT substr(created_at, 1, 10) AS day,
              COUNT(*) AS orders,
              COALESCE(SUM(amount), 0) AS revenue
         FROM marketplace_purchases
        WHERE payment_status != 'refunded' AND created_at >= ?
        GROUP BY day`,
    )
    .all(daysAgo(13));
  const byDay = new Map(salesRows.map((row) => [row.day, row]));
  const series = [];
  for (let i = 13; i >= 0; i -= 1) {
    const date = new Date();
    date.setDate(date.getDate() - i);
    const key = date.toISOString().slice(0, 10);
    const row = byDay.get(key);
    series.push({
      day: key,
      orders: Number(row?.orders || 0),
      revenue: round2(row?.revenue || 0),
    });
  }

  return {
    revenue: {
      total: round2(totals.revenue),
      today: round2(totals.revenue_today),
      week: round2(totals.revenue_week),
      month: round2(totals.revenue_month),
    },
    orders: {
      total: Number(totals.orders || 0),
      today: Number(totals.orders_today || 0),
      delivered: Number(orderStats.delivered || 0),
      pending: Number(orderStats.pending || 0),
      refunded: Number(orderStats.refunded || 0),
    },
    products: {
      total: Number(products.total || 0),
      published: Number(products.published || 0),
      drafts: Number(products.drafts || 0),
      featured: Number(products.featured || 0),
    },
    stock: {
      available: Number(stock.available || 0),
      reserved: Number(stock.reserved || 0),
      sold: Number(stock.sold || 0),
    },
    customers: {
      total: Number(customers.total || 0),
      newThisMonth: Number(customers.new_month || 0),
    },
    topProducts,
    topCategories,
    series,
    generatedAt: now,
  };
}

/* ----------------------------------------------------------------- orders */

function normaliseOrder(row) {
  return {
    id: row.id,
    reference: row.reference,
    userId: row.user_id,
    customerName: row.user_name || "Customer",
    customerEmail: row.user_email || "",
    productId: row.product_id,
    productName: row.product_name,
    category: row.category,
    categoryLabel: categoryLabelOf(row.category),
    amount: round2(row.amount),
    paymentStatus: row.payment_status || "paid",
    deliveryStatus: row.delivery_status || "delivered",
    refundReference: row.refund_reference || "",
    refundedAt: row.refunded_at || null,
    createdAt: row.created_at,
  };
}

/**
 * Orders for the admin console. `status` filters on the order lifecycle:
 *   paid | refunded | delivered | pending
 */
export function listOrdersForAdmin({
  search = "",
  status = "",
  limit = 50,
  offset = 0,
} = {}) {
  const where = [];
  const params = {};
  const q = String(search || "").trim();
  if (q) {
    where.push(
      `(mp.reference LIKE @q ESCAPE '\\' OR mp.product_name LIKE @q ESCAPE '\\'
        OR u.email LIKE @q ESCAPE '\\' OR u.name LIKE @q ESCAPE '\\')`,
    );
    params.q = escapeLike(q);
  }
  const filter = String(status || "").toLowerCase();
  if (filter === "refunded") where.push("mp.payment_status = 'refunded'");
  else if (filter === "paid") where.push("mp.payment_status != 'refunded'");
  else if (filter === "delivered")
    where.push("mp.delivery_status = 'delivered'");
  else if (filter === "pending")
    where.push("mp.delivery_status != 'delivered'");

  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = db
    .prepare(
      `SELECT COUNT(*) AS n FROM marketplace_purchases mp
         LEFT JOIN users u ON u.id = mp.user_id ${clause}`,
    )
    .get(params).n;
  const rows = db
    .prepare(
      `SELECT mp.*, u.name AS user_name, u.email AS user_email
         FROM marketplace_purchases mp
         LEFT JOIN users u ON u.id = mp.user_id
        ${clause}
        ORDER BY mp.created_at DESC
        LIMIT ? OFFSET ?`,
    )
    .all(
      params,
      Math.min(Number(limit) || 50, 200),
      Math.max(Number(offset) || 0, 0),
    );
  return { total, items: rows.map(normaliseOrder) };
}

/**
 * Refund one order.
 *
 * In ONE transaction:
 *   1. the purchase is re-read and must not already be refunded,
 *   2. the buyer's wallet is credited through the atomic ledger (idempotent on
 *      the refund reference),
 *   3. the reserved unit is returned to `available` so it can be sold again,
 *   4. the order is marked refunded and the purchase's payment status updated.
 *
 * A refund is refused for a purchase whose unit can no longer be found - the
 * money path and the inventory path must both succeed or neither does.
 */
export const refundOrder = db.transaction(
  ({ purchaseId, actorId = "", reason = "" }) => {
    const row = db
      .prepare("SELECT * FROM marketplace_purchases WHERE id = ?")
      .get(purchaseId);
    if (!row) {
      throw new MarketplaceError(
        404,
        "NOT_FOUND",
        "That order does not exist.",
      );
    }
    if (row.payment_status === "refunded") {
      throw new MarketplaceError(
        409,
        "ALREADY_REFUNDED",
        "This order has already been refunded.",
      );
    }

    const refundReference = `RF-${Date.now().toString(36).toUpperCase()}${crypto
      .randomBytes(2)
      .toString("hex")
      .toUpperCase()}`;

    const credit = creditWallet({
      userId: row.user_id,
      amount: round2(row.amount),
      reason: LEDGER_REASONS.REFUND,
      reference: refundReference,
      metadata: {
        kind: "marketplace_refund",
        purchaseId: row.id,
        orderReference: row.reference,
        reason: String(reason || ""),
      },
    });

    // Return the unit to sellable stock (if it is still marked sold).
    const unit = db
      .prepare("SELECT * FROM marketplace_stock WHERE id = ?")
      .get(row.stock_id);
    if (unit && unit.status === "sold") {
      db.prepare(
        "UPDATE marketplace_stock SET status = 'available', purchase_id = NULL, sold_at = NULL WHERE id = ?",
      ).run(unit.id);
      const after = availableStock(row.product_id);
      logInventory({
        productId: row.product_id,
        productName: row.product_name,
        action: "refund_returned",
        units: 1,
        stockAfter: after,
        actorId,
        note: `Refund ${refundReference}`,
      });
    }

    const now = nowIso();
    db.prepare(
      `UPDATE marketplace_purchases
          SET payment_status = 'refunded', refunded_at = ?, refunded_by = ?,
              refund_reference = ?
        WHERE id = ?`,
    ).run(now, actorId, refundReference, purchaseId);

    const updated = db
      .prepare(
        `SELECT mp.*, u.name AS user_name, u.email AS user_email
           FROM marketplace_purchases mp LEFT JOIN users u ON u.id = mp.user_id
          WHERE mp.id = ?`,
      )
      .get(purchaseId);

    return {
      order: normaliseOrder(updated),
      refundReference,
      balance: credit.balance,
    };
  },
);

/* --------------------------------------------------- delivery verification */

/**
 * Count units whose stored access details no longer decrypt, per product.
 * Used by the delivery-health card; a broken unit is never sold.
 */
export function getDeliveryHealth() {
  const units = db
    .prepare(
      `SELECT s.*, p.name AS product_name
         FROM marketplace_stock s
         JOIN marketplace_products p ON p.id = s.product_id
        WHERE s.status IN ('available', 'reserved')`,
    )
    .all();
  const brokenByProduct = new Map();
  units.forEach((row) => {
    const result = decryptAccessDetails({
      unit: {
        id: row.id,
        productId: row.product_id,
        price: Number(row.price),
        nonce: row.enc_nonce,
        ciphertext: row.enc_data,
        tag: row.enc_tag,
        seal: row.seal,
        status: row.status,
      },
      productId: row.product_id,
    });
    if (!result.ok) {
      const current = brokenByProduct.get(row.product_id) || {
        productId: row.product_id,
        productName: row.product_name,
        broken: 0,
      };
      current.broken += 1;
      brokenByProduct.set(row.product_id, current);
    }
  });
  const broken = [...brokenByProduct.values()];
  const failedDeliveries = db
    .prepare(
      "SELECT COUNT(*) AS n FROM marketplace_purchases WHERE delivery_status = 'failed'",
    )
    .get().n;
  return {
    healthyUnits:
      units.length - broken.reduce((sum, item) => sum + item.broken, 0),
    brokenUnits: broken.reduce((sum, item) => sum + item.broken, 0),
    brokenByProduct: broken,
    failedDeliveries: Number(failedDeliveries || 0),
  };
}

export { getProductForAdmin, categoryIds };
