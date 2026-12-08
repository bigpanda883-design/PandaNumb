/**
 * Panda Number - Active Logs marketplace
 * =======================================
 *
 * A marketplace for digital products (WhatsApp / Telegram / Instagram accounts
 * and the like) with REAL inventory. Nothing here invents stock or fakes a
 * sale:
 *
 *   marketplace_products  - what the admin sells: copy, price, category, image,
 *                           description, active flag. `stock` is DERIVED from the
 *                           stock units, never typed by hand, so it cannot drift
 *                           away from what can actually be delivered.
 *   marketplace_stock     - one row per deliverable unit. Access details are
 *                           stored encrypted (see marketplaceSecrets.js) plus an
 *                           HMAC seal that binds the unit to the product and the
 *                           price it was sold at.
 *   marketplace_purchases - one row per successful order. The UNIQUE
 *                           (user_id, idempotency_key) index is what makes a
 *                           double-click or a retried request charge once.
 *
 * A purchase runs inside ONE SQLite transaction: reserve a unit, debit the
 * wallet (atomic balance check), record the order. If any step fails, all of it
 * is rolled back - money can never leave a wallet without a unit, and a unit can
 * never disappear without a recorded purchase.
 */
import crypto from "node:crypto";
import db, { nowIso, debitWallet, LEDGER_REASONS } from "./db.js";
import {
  encryptAccessDetails,
  decryptAccessDetails,
} from "./marketplaceSecrets.js";

// Wallet money is always moved through db.js's atomic debit (the balance check
// and the subtraction are one SQL statement there), never locally.
const LEDGER_PURCHASE_REASON = LEDGER_REASONS.PURCHASE;

export const MARKETPLACE_CATEGORIES = Object.freeze([
  { id: "whatsapp", label: "WhatsApp" },
  { id: "telegram", label: "Telegram" },
  { id: "instagram", label: "Instagram" },
  { id: "facebook", label: "Facebook" },
  { id: "tiktok", label: "TikTok" },
  { id: "gmail", label: "Gmail" },
  { id: "other", label: "Other products" },
]);

const CATEGORY_IDS = new Set(MARKETPLACE_CATEGORIES.map((item) => item.id));
const LOW_STOCK_THRESHOLD = 5;
const MAX_IMAGE_LENGTH = 1_500_000; // ~1 MB binary as a data URL
const IMAGE_PATTERN =
  /^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

db.exec(`
  CREATE TABLE IF NOT EXISTS marketplace_products (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    category       TEXT NOT NULL,
    image_url      TEXT NOT NULL DEFAULT '',
    description    TEXT NOT NULL DEFAULT '',
    price          REAL NOT NULL,
    status         TEXT NOT NULL DEFAULT 'active',
    sort_priority  INTEGER NOT NULL DEFAULT 0,
    created_by     TEXT NOT NULL DEFAULT '',
    updated_by     TEXT NOT NULL DEFAULT '',
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_marketplace_products_category
    ON marketplace_products(category, status);

  CREATE TABLE IF NOT EXISTS marketplace_stock (
    id          TEXT PRIMARY KEY,
    product_id  TEXT NOT NULL REFERENCES marketplace_products(id) ON DELETE CASCADE,
    label       TEXT NOT NULL DEFAULT '',
    price       REAL NOT NULL,
    enc_form    TEXT NOT NULL,
    enc_nonce   TEXT NOT NULL,
    enc_data    TEXT NOT NULL,
    enc_tag     TEXT NOT NULL,
    seal        TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'available',
    purchase_id TEXT,
    created_at  TEXT NOT NULL,
    sold_at     TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_marketplace_stock_product
    ON marketplace_stock(product_id, status, created_at);

  CREATE TABLE IF NOT EXISTS marketplace_purchases (
    id               TEXT PRIMARY KEY,
    reference        TEXT NOT NULL UNIQUE,
    user_id          TEXT NOT NULL,
    product_id       TEXT NOT NULL REFERENCES marketplace_products(id),
    stock_id         TEXT NOT NULL UNIQUE REFERENCES marketplace_stock(id),
    product_name     TEXT NOT NULL,
    category         TEXT NOT NULL,
    amount           REAL NOT NULL,
    delivery_status  TEXT NOT NULL DEFAULT 'delivered',
    idempotency_key  TEXT NOT NULL,
    created_at       TEXT NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_marketplace_purchases_idem
    ON marketplace_purchases(user_id, idempotency_key);

  CREATE INDEX IF NOT EXISTS idx_marketplace_purchases_user
    ON marketplace_purchases(user_id, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_marketplace_purchases_product
    ON marketplace_purchases(product_id, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_marketplace_purchases_created
    ON marketplace_purchases(created_at DESC);
`);

/* --------------------------------------------------------------------- errors */

/** A business outcome the UI must show verbatim (not a crash). */
export class MarketplaceError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "MarketplaceError";
    this.status = status;
    this.code = code;
  }
}

/* ------------------------------------------------------------------- helpers */

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

function newReference() {
  // Human-quotable and collision-resistant: PN-<time><random>.
  return `PN-${Date.now().toString(36).toUpperCase()}${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;
}

function stockStatusOf(stock, status) {
  if (status === "disabled") return "disabled";
  if (!stock || stock <= 0) return "out_of_stock";
  if (stock <= LOW_STOCK_THRESHOLD) return "low_stock";
  return "available";
}

function escapeLike(value) {
  return `%${String(value).replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
}

function firstError(errors) {
  return errors[Object.keys(errors)[0]];
}

function splitLines(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function normaliseUnit(row) {
  return {
    id: row.id,
    productId: row.product_id,
    price: Number(row.price),
    nonce: row.enc_nonce,
    ciphertext: row.enc_data,
    tag: row.enc_tag,
    seal: row.seal,
    status: row.status,
  };
}

/** Public shape: what a buyer may see. Never contains stock secrets. */
function toPublicProduct(row) {
  const stock = Number(row.stock || 0);
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    categoryLabel: row.category_label || row.category,
    imageUrl: row.image_url || "",
    description: row.description || "",
    price: round2(row.price),
    compareAtPrice: round2(row.compare_at_price || 0),
    features: safeFeatures(row.features),
    deliveryMethod: row.delivery_method || "instant",
    deliveryInstructions: row.delivery_instructions || "",
    featured: Boolean(row.featured),
    stock,
    availability: stockStatusOf(stock, row.status),
    soldCount: Number(row.sold_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function safeFeatures(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
  } catch {
    return [];
  }
}

function toAdminProduct(row) {
  return {
    ...toPublicProduct(row),
    status: row.status,
    lowStockThreshold: LOW_STOCK_THRESHOLD,
    revenue: round2(row.revenue || 0),
    /** Access details exist and decrypt correctly for this product's stock. */
    secretsHealthy: row.broken_stock === 0,
    brokenStock: Number(row.broken_stock || 0),
  };
}

/** Shared aggregate columns for a product row. */
const PRODUCT_COLUMNS = `
  p.*,
  (SELECT label FROM marketplace_categories c WHERE c.id = p.category) AS category_label,
  (SELECT COUNT(*) FROM marketplace_stock s
     WHERE s.product_id = p.id AND s.status = 'available') AS stock,
  (SELECT COUNT(*) FROM marketplace_stock s
     WHERE s.product_id = p.id AND s.status = 'sold') AS sold_stock,
  COALESCE((SELECT COUNT(*) FROM marketplace_purchases mp
     WHERE mp.product_id = p.id), 0) AS sold_count,
  COALESCE((SELECT SUM(mp.amount) FROM marketplace_purchases mp
     WHERE mp.product_id = p.id), 0) AS revenue
`;

function countBrokenStock(productId) {
  const units = db
    .prepare("SELECT * FROM marketplace_stock WHERE product_id = ?")
    .all(productId);
  return units.filter(
    (unit) => !decryptAccessDetails({ unit: normaliseUnit(unit), productId }).ok,
  ).length;
}

export function getProductForAdmin(id) {
  const row = db
    .prepare(
      `SELECT ${PRODUCT_COLUMNS} FROM marketplace_products p WHERE p.id = ?`,
    )
    .get(id);
  if (!row) return null;
  return toAdminProduct({ ...row, broken_stock: countBrokenStock(id) });
}

/* ------------------------------------------------------------------ catalogue */

export function listCategories() {
  return MARKETPLACE_CATEGORIES.map((item) => ({ ...item }));
}

/* --------------------------------------------------------------- validation */

function validateProductInput(input, { partial = false } = {}) {
  const errors = {};
  const out = {};

  if (!partial || input.name !== undefined) {
    const name = String(input.name ?? "").trim();
    if (!name) errors.name = "Product name is required.";
    else if (name.length > 120)
      errors.name = "Keep the name under 120 characters.";
    else out.name = name;
  }

  if (!partial || input.category !== undefined) {
    const category = String(input.category ?? "")
      .trim()
      .toLowerCase();
    if (!CATEGORY_IDS.has(category)) errors.category = "Choose a valid category.";
    else out.category = category;
  }

  if (!partial || input.imageUrl !== undefined) {
    const raw = String(input.imageUrl ?? "").trim();
    if (!raw) out.imageUrl = "";
    else if (!IMAGE_PATTERN.test(raw))
      errors.imageUrl =
        "Upload a PNG, JPG, WEBP, GIF or SVG image for this product.";
    else if (raw.length > MAX_IMAGE_LENGTH)
      errors.imageUrl = "That image is too large. Use one under 1 MB.";
    else out.imageUrl = raw;
  }

  if (!partial || input.description !== undefined) {
    const description = String(input.description ?? "").trim();
    if (!description) errors.description = "A product description is required.";
    else if (description.length > 4000)
      errors.description = "Keep the description under 4000 characters.";
    else out.description = description;
  }

  if (!partial || input.price !== undefined) {
    const price = Number(input.price);
    if (!Number.isFinite(price) || price <= 0)
      errors.price = "Enter a selling price above ₦0.";
    else if (price > 100_000_000) errors.price = "That price is too high.";
    else out.price = round2(price);
  }

  if (!partial || input.status !== undefined) {
    const status = String(input.status ?? "active")
      .trim()
      .toLowerCase();
    if (!["active", "disabled"].includes(status))
      errors.status = "Status must be active or disabled.";
    else out.status = status;
  }

  if (input.accessDetails !== undefined && !partial) {
    const accessDetails = String(input.accessDetails ?? "").trim();
    if (!accessDetails)
      errors.accessDetails =
        "Add the access details a buyer receives (one per line).";
    out.accessDetails = accessDetails;
  }

  if (input.stock !== undefined && !partial) {
    const stock = Number(input.stock);
    if (!Number.isInteger(stock) || stock < 0)
      errors.stock = "Stock must be a whole number, 0 or more.";
    else if (stock > 5000) errors.stock = "Add at most 5000 units at a time.";
    out.stock = stock;
  }

  return { errors, values: out };
}

/* ------------------------------------------------------------------- stock */

function insertUnits({ productId, lines, price, now }) {
  const insert = db.prepare(
    `INSERT INTO marketplace_stock
       (id, product_id, label, price, enc_form, enc_nonce, enc_data, enc_tag,
        seal, status, created_at)
     VALUES (@id, @productId, @label, @price, @form, @nonce, @ciphertext, @tag,
             @seal, 'available', @now)`,
  );
  lines.forEach((line, index) => {
    const encrypted = encryptAccessDetails({
      plaintext: line,
      productId,
      price,
    });
    insert.run({
      id: crypto.randomUUID(),
      productId,
      label: `Unit ${index + 1} · ${now}`,
      price,
      form: encrypted.form,
      nonce: encrypted.nonce,
      ciphertext: encrypted.ciphertext,
      tag: encrypted.tag,
      seal: encrypted.seal,
      now,
    });
  });
}

/**
 * Move every AVAILABLE unit's price (and its seal) to the product's new price.
 *
 * The seal exists so that a price changed directly in the database cannot be
 * charged for inventory that was never listed at it. An admin edit through this
 * module is explicitly the authorized "this is the new price" action, so the
 * available units are re-priced and re-sealed together. SOLD units keep the
 * price the buyer paid - that is their receipt.
 */
function repricedUnits(productId, price) {
  const units = db
    .prepare("SELECT * FROM marketplace_stock WHERE product_id = ? AND status = 'available'")
    .all(productId);
  const update = db.prepare(
    "UPDATE marketplace_stock SET price = ?, seal = ? WHERE id = ?",
  );
  units.forEach((row) => {
    const decrypted = decryptAccessDetails({
      unit: normaliseUnit(row),
      productId,
    });
    if (!decrypted.ok) return; // already-broken units stay broken and are flagged
    const resealed = encryptAccessDetails({
      plaintext: decrypted.plaintext,
      productId,
      price,
    });
    // The ciphertext is unchanged; only the price and its seal move.
    update.run(price, resealed.seal, row.id);
  });
}

/* ------------------------------------------------------------------- admin */

function summarise(products) {
  const summary = {
    totalProducts: products.length,
    availableProducts: 0,
    lowStockProducts: 0,
    outOfStockProducts: 0,
    disabledProducts: 0,
    totalUnits: 0,
    unitsAvailable: 0,
    unitsSold: 0,
    totalPurchases: 0,
    revenue: 0,
  };
  products.forEach((product) => {
    if (product.availability === "available") summary.availableProducts += 1;
    else if (product.availability === "low_stock")
      summary.lowStockProducts += 1;
    else if (product.availability === "out_of_stock")
      summary.outOfStockProducts += 1;
    else summary.disabledProducts += 1;
    summary.totalUnits += product.stock + product.soldCount;
    summary.unitsAvailable += product.stock;
    summary.unitsSold += product.soldCount;
    summary.totalPurchases += product.soldCount;
    summary.revenue += Number(product.revenue || 0);
  });
  summary.revenue = round2(summary.revenue);
  return summary;
}

export function listProductsForAdmin({
  search = "",
  category = "",
  status = "",
  limit = 50,
  offset = 0,
} = {}) {
  const where = [];
  const params = {};
  const q = String(search || "").trim();
  if (q) {
    where.push(
      "(p.name LIKE @q ESCAPE '\\' OR p.description LIKE @q ESCAPE '\\')",
    );
    params.q = escapeLike(q);
  }
  if (CATEGORY_IDS.has(category)) {
    where.push("p.category = @category");
    params.category = category;
  }

  const all = db
    .prepare(
      `SELECT ${PRODUCT_COLUMNS} FROM marketplace_products p ${
        where.length ? `WHERE ${where.join(" AND ")}` : ""
      } ORDER BY p.created_at DESC`,
    )
    .all(params)
    .map((row) =>
      toAdminProduct({ ...row, broken_stock: countBrokenStock(row.id) }),
    );

  const filtered = status
    ? all.filter((product) => product.availability === status)
    : all;
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 500);
  const safeOffset = Math.max(Number(offset) || 0, 0);

  return {
    items: filtered.slice(safeOffset, safeOffset + safeLimit),
    total: filtered.length,
    limit: safeLimit,
    offset: safeOffset,
    summary: summarise(all),
  };
}

/* ---------------------------------------------------------- admin mutations */

export const createProduct = db.transaction(({ actorId = "", input }) => {
  const { errors, values } = validateProductInput(input);
  if (Object.keys(errors).length) {
    throw new MarketplaceError(400, "INVALID_INPUT", firstError(errors));
  }
  const lines = splitLines(values.accessDetails);
  if (lines.length === 0) {
    throw new MarketplaceError(
      400,
      "INVALID_INPUT",
      "Add at least one unit of access details for this product.",
    );
  }
  if (values.stock !== undefined && values.stock !== lines.length) {
    throw new MarketplaceError(
      400,
      "INVALID_INPUT",
      `You listed ${lines.length} access detail line(s) but entered a stock of ${values.stock}. They must match.`,
    );
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  db.prepare(
    `INSERT INTO marketplace_products
       (id, name, category, image_url, description, price, status,
        created_by, updated_by, created_at, updated_at)
     VALUES (@id, @name, @category, @imageUrl, @description, @price, @status,
             @actorId, @actorId, @now, @now)`,
  ).run({
    id,
    name: values.name,
    category: values.category,
    imageUrl: values.imageUrl || "",
    description: values.description,
    price: values.price,
    status: values.status || "active",
    actorId,
    now,
  });

  insertUnits({ productId: id, lines, price: values.price, now });
  return getProductForAdmin(id);
});

export const updateProduct = db.transaction(({ id, actorId = "", input }) => {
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
  const { errors, values } = validateProductInput(input, { partial: true });
  if (Object.keys(errors).length) {
    throw new MarketplaceError(400, "INVALID_INPUT", firstError(errors));
  }
  const next = {
    name: values.name ?? existing.name,
    category: values.category ?? existing.category,
    imageUrl: values.imageUrl ?? existing.image_url,
    description: values.description ?? existing.description,
    price: values.price ?? Number(existing.price),
    status: values.status ?? existing.status,
  };
  db.prepare(
    `UPDATE marketplace_products
        SET name = @name, category = @category, image_url = @imageUrl,
            description = @description, price = @price, status = @status,
            updated_by = @actorId, updated_at = @now
      WHERE id = @id`,
  ).run({ ...next, id, actorId, now: nowIso() });

  if (Number(next.price) !== Number(existing.price)) {
    repricedUnits(id, next.price);
  }
  return getProductForAdmin(id);
});

/** Add more stock to an existing product (one deliverable per line). */
export const addStock = db.transaction(({ id, accessDetails }) => {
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
  const lines = splitLines(accessDetails);
  if (lines.length === 0) {
    throw new MarketplaceError(
      400,
      "INVALID_INPUT",
      "Add at least one line of access details.",
    );
  }
  if (lines.length > 5000) {
    throw new MarketplaceError(
      400,
      "INVALID_INPUT",
      "Add at most 5000 units at a time.",
    );
  }
  const now = nowIso();
  insertUnits({ productId: id, lines, price: round2(existing.price), now });
  db.prepare("UPDATE marketplace_products SET updated_at = ? WHERE id = ?").run(
    now,
    id,
  );
  return getProductForAdmin(id);
});

/**
 * Delete a product.
 *
 * A product with a sales history is NOT deleted outright: those purchases are
 * the customer's record and the revenue history must not silently vanish. It is
 * disabled instead and the caller is told which happened.
 */
export const deleteProduct = db.transaction(({ id, actorId = "" }) => {
  const existing = db
    .prepare("SELECT id, name FROM marketplace_products WHERE id = ?")
    .get(id);
  if (!existing) {
    throw new MarketplaceError(
      404,
      "NOT_FOUND",
      "That product no longer exists.",
    );
  }
  const sold = db
    .prepare(
      "SELECT COUNT(*) AS n FROM marketplace_purchases WHERE product_id = ?",
    )
    .get(id).n;
  if (sold > 0) {
    db.prepare(
      "UPDATE marketplace_products SET status = 'disabled', updated_by = ?, updated_at = ? WHERE id = ?",
    ).run(actorId, nowIso(), id);
    return {
      removed: false,
      disabled: true,
      purchases: sold,
      message: `"${existing.name}" has ${sold} sale(s), so it was disabled instead of deleted. Its purchase history is kept.`,
    };
  }
  db.prepare("DELETE FROM marketplace_stock WHERE product_id = ?").run(id);
  db.prepare("DELETE FROM marketplace_products WHERE id = ?").run(id);
  return {
    removed: true,
    disabled: false,
    purchases: 0,
    message: `"${existing.name}" was deleted.`,
  };
});

/* ------------------------------------------------------------ admin history */

export function listPurchasesForProduct({
  productId,
  limit = 25,
  offset = 0,
} = {}) {
  const rows = db
    .prepare(
      `SELECT mp.*, u.name AS user_name, u.email AS user_email
         FROM marketplace_purchases mp
         LEFT JOIN users u ON u.id = mp.user_id
        WHERE mp.product_id = ?
        ORDER BY mp.created_at DESC
        LIMIT ? OFFSET ?`,
    )
    .all(
      productId,
      Math.min(Number(limit) || 25, 200),
      Math.max(Number(offset) || 0, 0),
    );
  return rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    buyerName: row.user_name || "Customer",
    buyerEmail: row.user_email || "",
    amount: round2(row.amount),
    deliveryStatus: row.delivery_status,
    createdAt: row.created_at,
  }));
}

export function listAllPurchasesForAdmin({
  search = "",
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
  return {
    total,
    items: rows.map((row) => ({
      id: row.id,
      reference: row.reference,
      productId: row.product_id,
      productName: row.product_name,
      category: row.category,
      buyerName: row.user_name || "Customer",
      buyerEmail: row.user_email || "",
      amount: round2(row.amount),
      deliveryStatus: row.delivery_status,
      createdAt: row.created_at,
    })),
  };
}

/* ------------------------------------------------------------------- public */

export function listPublicProducts({
  search = "",
  category = "",
  availability = "",
} = {}) {
  const rows = db
    .prepare(
      `SELECT ${PRODUCT_COLUMNS} FROM marketplace_products p
        WHERE p.publication = 'published'`,
    )
    .all();
  const q = String(search || "")
    .trim()
    .toLowerCase();
  const categoryLabel =
    MARKETPLACE_CATEGORIES.find((c) => c.id === category)?.label || "";

  const newArrivalIds = new Set(
    db
      .prepare(
        `SELECT product_id FROM marketplace_stock
          GROUP BY product_id
          ORDER BY MAX(created_at) DESC
          LIMIT 6`,
      )
      .all()
      .map((row) => row.product_id),
  );
  const popularIds = new Set(
    db
      .prepare(
        `SELECT product_id FROM marketplace_purchases
          GROUP BY product_id
          ORDER BY COUNT(*) DESC, MAX(created_at) DESC
          LIMIT 6`,
      )
      .all()
      .map((row) => row.product_id),
  );

  const matches = (item) => {
    if (q) {
      const haystack =
        `${item.name} ${item.description} ${item.category} ${item.categoryLabel || categoryLabel}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    if (category && item.category !== category) return false;
    if (availability === "in_stock" && item.stock <= 0) return false;
    if (availability === "low_stock" && item.availability !== "low_stock")
      return false;
    if (availability === "out_of_stock" && item.availability !== "out_of_stock")
      return false;
    return true;
  };

  const visible = rows
    .map(toPublicProduct)
    // Drafts are admin work-in-progress and disabled products are hidden from
    // buyers; only published, active products reach the storefront.
    .filter((item) => item.availability !== "disabled")
    .map((item) => ({
      ...item,
      isNew: newArrivalIds.has(item.id),
      isPopular: popularIds.has(item.id),
    }));

  return {
    items: visible,
    matches: visible.filter(matches).length,
    categories: listPublicCategoryOptions(visible),
  };
}

/**
 * Category chips for the storefront.
 *
 * Admin-created categories come from `marketplace_categories`; the built-in
 * list is used only as a fallback when that table is somehow empty.
 */
function listPublicCategoryOptions(visible) {
  const stored = db
    .prepare(
      "SELECT id, label FROM marketplace_categories ORDER BY sort_order ASC, label ASC",
    )
    .all();
  const source = stored.length ? stored : MARKETPLACE_CATEGORIES;
  return source.map((entry) => ({
    id: entry.id,
    label: entry.label,
    count: visible.filter((item) => item.category === entry.id).length,
  }));
}

/** One product for the details screen, plus related products. */
export function getPublicProduct(id) {
  const row = db
    .prepare(
      `SELECT ${PRODUCT_COLUMNS} FROM marketplace_products p WHERE p.id = ?`,
    )
    .get(id);
  if (!row) return null;
  const product = toPublicProduct(row);
  if (product.availability === "disabled") return null;
  if (row.publication && row.publication !== "published") return null;

  const related = db
    .prepare(
      `SELECT ${PRODUCT_COLUMNS} FROM marketplace_products p
        WHERE p.id != ? AND p.status = 'active' AND p.publication = 'published'
          AND p.category = ?
        ORDER BY sold_count DESC, p.created_at DESC LIMIT 6`,
    )
    .all(id, row.category)
    .map(toPublicProduct);
  return { product, related };
}

/* ----------------------------------------------------------------- purchase */

function summarisePurchase(row) {
  return {
    id: row.id,
    reference: row.reference,
    productId: row.product_id,
    productName: row.product_name,
    category: row.category,
    amount: round2(row.amount),
    deliveryStatus: row.delivery_status,
    paymentStatus: row.payment_status || "paid",
    refundReference: row.refund_reference || "",
    createdAt: row.created_at,
  };
}

/**
 * Buy one unit of a product with the wallet.
 *
 * Everything happens in one transaction:
 *   1. the caller's idempotency key is checked (a replay returns the ORIGINAL
 *      purchase instead of charging again),
 *   2. the product is re-read and must be active with available stock,
 *   3. the price is taken from the DATABASE, never from the request,
 *   4. a unit is reserved with a conditional UPDATE (`status = 'available'`),
 *      so two buyers can never take the same unit,
 *   5. the wallet is debited with the atomic balance check,
 *   6. the purchase row is written and the unit is marked sold.
 *
 * A thrown error rolls the whole thing back.
 */
export const purchaseProduct = db.transaction(
  ({ userId, productId, idempotencyKey }) => {
    const key = String(idempotencyKey || "").trim();
    if (!key || key.length < 8) {
      throw new MarketplaceError(
        400,
        "INVALID_INPUT",
        "A purchase needs an idempotency key.",
      );
    }

    const replay = db
      .prepare(
        "SELECT * FROM marketplace_purchases WHERE user_id = ? AND idempotency_key = ?",
      )
      .get(userId, key);
    if (replay) {
      return { purchase: summarisePurchase(replay), replayed: true };
    }

    const product = db
      .prepare("SELECT * FROM marketplace_products WHERE id = ?")
      .get(productId);
    if (!product) {
      throw new MarketplaceError(
        404,
        "NOT_FOUND",
        "That product no longer exists.",
      );
    }
    if (product.status !== "active") {
      throw new MarketplaceError(
        409,
        "UNAVAILABLE",
        "This product is no longer available for purchase.",
      );
    }
    if (product.publication && product.publication !== "published") {
      throw new MarketplaceError(
        409,
        "UNAVAILABLE",
        "This product is not on sale yet.",
      );
    }

    const price = round2(product.price);
    if (!Number.isFinite(price) || price <= 0) {
      throw new MarketplaceError(
        409,
        "UNAVAILABLE",
        "This product has no valid price.",
      );
    }

    const unit = db
      .prepare(
        `SELECT * FROM marketplace_stock
          WHERE product_id = ? AND status = 'available'
          ORDER BY created_at ASC, id ASC LIMIT 1`,
      )
      .get(productId);
    if (!unit) {
      throw new MarketplaceError(
        409,
        "OUT_OF_STOCK",
        "This product just went out of stock. Refresh to see what is available.",
      );
    }

    const reserved = db
      .prepare(
        "UPDATE marketplace_stock SET status = 'reserved' WHERE id = ? AND status = 'available'",
      )
      .run(unit.id);
    if (reserved.changes !== 1) {
      // Another request took this exact unit between the SELECT and UPDATE.
      throw new MarketplaceError(
        409,
        "OUT_OF_STOCK",
        "Another buyer took the last one. Please try again.",
      );
    }

    const purchaseId = crypto.randomUUID();
    const reference = newReference();
    let debit;
    try {
      debit = debitWallet({
        userId,
        amount: price,
        reason: LEDGER_PURCHASE_REASON,
        reference,
        metadata: {
          kind: "marketplace",
          productId,
          productName: product.name,
          purchaseId,
        },
      });
    } catch (error) {
      if (String(error?.message || "") === "UNKNOWN_USER") {
        throw new MarketplaceError(
          401,
          "UNAUTHORIZED",
          "Your account could not be found.",
        );
      }
      throw error;
    }
    if (!debit?.ok) {
      throw new MarketplaceError(
        402,
        "INSUFFICIENT_FUNDS",
        "Your wallet balance is not enough for this purchase.",
      );
    }

    const now = nowIso();
    db.prepare(
      `INSERT INTO marketplace_purchases
         (id, reference, user_id, product_id, stock_id, product_name, category,
          amount, delivery_status, idempotency_key, created_at, payment_status)
       VALUES (@id, @reference, @userId, @productId, @stockId, @productName,
               @category, @amount, 'delivered', @key, @now, 'paid')`,
    ).run({
      id: purchaseId,
      reference,
      userId,
      productId,
      stockId: unit.id,
      productName: product.name,
      category: product.category,
      amount: price,
      key,
      now,
    });

    db.prepare(
      "UPDATE marketplace_stock SET status = 'sold', purchase_id = ?, sold_at = ? WHERE id = ?",
    ).run(purchaseId, now, unit.id);

    const saved = db
      .prepare("SELECT * FROM marketplace_purchases WHERE id = ?")
      .get(purchaseId);
    return {
      purchase: summarisePurchase(saved),
      balance: debit.balance,
      replayed: false,
    };
  },
);

/* ------------------------------------------------------------- my purchases */

/** A buyer's own purchases. NEVER includes access details. */
export function listPurchasesForUser(userId, { limit = 100, offset = 0 } = {}) {
  const total = db
    .prepare(
      "SELECT COUNT(*) AS n FROM marketplace_purchases WHERE user_id = ?",
    )
    .get(userId).n;
  const rows = db
    .prepare(
      `SELECT mp.*, p.image_url, p.delivery_instructions, p.delivery_method,
              c.label AS category_label
         FROM marketplace_purchases mp
         LEFT JOIN marketplace_products p ON p.id = mp.product_id
         LEFT JOIN marketplace_categories c ON c.id = mp.category
        WHERE mp.user_id = ?
        ORDER BY mp.created_at DESC
        LIMIT ? OFFSET ?`,
    )
    .all(
      userId,
      Math.min(Number(limit) || 100, 300),
      Math.max(Number(offset) || 0, 0),
    );
  return {
    total,
    items: rows.map((row) => ({
      ...summarisePurchase(row),
      imageUrl: row.image_url || "",
      categoryLabel: row.category_label || row.category,
      deliveryMethod: row.delivery_method || "instant",
      deliveryInstructions: row.delivery_instructions || "",
    })),
  };
}

/**
 * Access details for ONE purchase, for its owner only.
 *
 * Ownership is checked against the purchaser's user id on the server; a
 * purchase id belonging to somebody else is reported as not found, so the API
 * does not even reveal that it exists.
 */
export function revealPurchaseAccess({ userId, purchaseId }) {
  const purchase = db
    .prepare("SELECT * FROM marketplace_purchases WHERE id = ? AND user_id = ?")
    .get(purchaseId, userId);
  if (!purchase) {
    throw new MarketplaceError(
      404,
      "NOT_FOUND",
      "That purchase could not be found.",
    );
  }
  const row = db
    .prepare("SELECT * FROM marketplace_stock WHERE id = ?")
    .get(purchase.stock_id);
  if (!row) {
    throw new MarketplaceError(
      404,
      "NOT_FOUND",
      "The access details for this purchase are missing.",
    );
  }
  const decrypted = decryptAccessDetails({
    unit: normaliseUnit(row),
    productId: purchase.product_id,
  });
  if (!decrypted.ok) {
    throw new MarketplaceError(
      409,
      "ACCESS_UNAVAILABLE",
      "The access details for this purchase could not be verified. Contact support with your reference.",
    );
  }
  return { reference: purchase.reference, accessDetails: decrypted.plaintext };
}
