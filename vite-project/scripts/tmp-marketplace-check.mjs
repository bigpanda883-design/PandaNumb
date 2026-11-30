/**
 * Temporary end-to-end check of the Active Logs marketplace API against a
 * running dev server. Creates its own product and users, then removes them.
 *
 *   node scripts/tmp-marketplace-check.mjs
 */
const ORIGIN = process.env.QA_ORIGIN || "http://127.0.0.1:5173";
const RESULTS = [];
let failures = 0;

function check(name, ok, detail = "") {
  RESULTS.push(
    `${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  :: ${detail}` : ""}`,
  );
  if (!ok) failures += 1;
}

async function call(path, { method = "GET", token, body, headers = {} } = {}) {
  const res = await fetch(`${ORIGIN}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text.slice(0, 200) };
  }
  return { status: res.status, data };
}

const stamp = Date.now();
const password = "MarketPass1!";

async function signUp(tag) {
  const email = `mkt-${tag}-${stamp}@example.test`;
  const r = await call("/api/auth/signup", {
    method: "POST",
    body: {
      fullName: `Mkt ${tag}`,
      email,
      phone: `+23481${String(stamp).slice(-8)}${tag.length}`,
      password,
    },
  });
  return { email, token: r.data?.token, status: r.status, data: r.data };
}

// 1. Admin sign-in (seeded super_admin fixture).
const adminLogin = await call("/api/auth/login", {
  method: "POST",
  body: { email: "overview.qa@panda.test", password: "SmokePass1!" },
});
const adminToken = adminLogin.data?.token;
check(
  "admin login",
  adminLogin.status === 200 && !!adminToken,
  `status ${adminLogin.status}`,
);

// 2. Public catalogue is reachable without auth.
const publicList = await call("/api/marketplace/products");
check(
  "public catalogue",
  publicList.status === 200 && Array.isArray(publicList.data?.items),
);

// 3. Admin product validation rejects bad input.
const bad = await call("/api/admin/marketplace/products", {
  method: "POST",
  token: adminToken,
  body: { name: "", category: "nope", price: -5, description: "" },
});
check(
  "validation rejects bad product",
  bad.status === 400 && !!bad.data?.message,
  `${bad.status} ${bad.data?.message}`,
);

// 4. A customer cannot reach the admin marketplace API.
const customer = await signUp("buyer");
check(
  "signup buyer",
  customer.status === 201 || customer.status === 200,
  `status ${customer.status} ${customer.data?.message || ""}`,
);

const forbidden = await call("/api/admin/marketplace/products", {
  token: customer.token,
});
check(
  "customer blocked from admin",
  forbidden.status === 403,
  `status ${forbidden.status}`,
);

// 5. Create a product with 2 units at ₦1,500.
const created = await call("/api/admin/marketplace/products", {
  method: "POST",
  token: adminToken,
  body: {
    name: `QA WhatsApp aged ${stamp}`,
    category: "whatsapp",
    description: "QA fixture product. Removed automatically.",
    price: 1500,
    status: "active",
    accessDetails:
      "user1@example.test : pass-one\nuser2@example.test : pass-two",
  },
});
const product = created.data?.product;
check(
  "create product",
  created.status === 201 &&
    product?.stock === 2 &&
    product?.availability === "available",
  `${created.status} stock=${product?.stock} availability=${product?.availability}`,
);

// 6. The product appears in the public catalogue with the REAL stock.
const afterCreate = await call("/api/marketplace/products");
const listed = afterCreate.data?.items?.find((p) => p.id === product?.id);
check(
  "public listing shows product",
  !!listed && listed.stock === 2,
  `stock=${listed?.stock}`,
);
check(
  "public payload has no secrets",
  JSON.stringify(afterCreate.data).includes("pass-one") === false &&
    JSON.stringify(afterCreate.data).includes("pass-two") === false,
);

// 7. A wallet with no money cannot buy: 402, and stock must not change.
const broke = await call("/api/marketplace/purchase", {
  method: "POST",
  token: customer.token,
  body: { productId: product?.id },
});
check(
  "insufficient funds refused",
  broke.status === 402 && broke.data?.error === "INSUFFICIENT_FUNDS",
  `${broke.status} ${broke.data?.error}`,
);
const afterBroke = await call(`/api/marketplace/products/${product?.id}`);
check(
  "failed purchase left stock intact",
  afterBroke.data?.product?.stock === 2,
  `stock=${afterBroke.data?.product?.stock}`,
);

// ---- credit the buyer straight in the DB (there is no HTTP path to money) --
const { default: Database } = await import("better-sqlite3");
const path = await import("node:path");
const db = new Database(path.resolve("server/data/panda.db"));
const buyer = db
  .prepare("SELECT id FROM users WHERE email = ?")
  .get(customer.email);
db.prepare(
  "UPDATE users SET wallet_balance = wallet_balance + 10000 WHERE id = ?",
).run(buyer.id);
const balanceBefore = db
  .prepare("SELECT wallet_balance AS b FROM users WHERE id = ?")
  .get(buyer.id).b;

// 8. A real purchase.
const key = `qa-${stamp}-purchase-1`;
const bought = await call("/api/marketplace/purchase", {
  method: "POST",
  token: customer.token,
  headers: { "Idempotency-Key": key },
  body: { productId: product.id, price: 1, idempotencyKey: key },
});
const purchase = bought.data?.purchase;
check(
  "purchase succeeds",
  bought.status === 201 && !!purchase?.reference,
  `${bought.status} ref=${purchase?.reference}`,
);
check(
  "paid the DATABASE price, not the request price",
  purchase?.amount === 1500,
  `amount=${purchase?.amount}`,
);
check(
  "purchase response has no access details",
  !JSON.stringify(bought.data).includes("pass-"),
  "leaked",
);

const balanceAfter = db
  .prepare("SELECT wallet_balance AS b FROM users WHERE id = ?")
  .get(buyer.id).b;
check(
  "wallet debited once",
  Math.abs(balanceBefore - 1500 - balanceAfter) < 0.001,
  `before=${balanceBefore} after=${balanceAfter}`,
);

// 9. Replaying the same idempotency key must NOT charge twice.
const replay = await call("/api/marketplace/purchase", {
  method: "POST",
  token: customer.token,
  headers: { "Idempotency-Key": key },
  body: { productId: product.id, idempotencyKey: key },
});
const balanceReplay = db
  .prepare("SELECT wallet_balance AS b FROM users WHERE id = ?")
  .get(buyer.id).b;
check(
  "replay returns original purchase",
  replay.data?.purchase?.reference === purchase?.reference &&
    replay.data?.replayed === true,
);
check(
  "replay charged nothing",
  balanceReplay === balanceAfter,
  `after=${balanceReplay} replay=${balanceAfter}`,
);

// 10. Stock decremented by exactly one.
const afterBuy = await call(`/api/marketplace/products/${product.id}`);
check(
  "stock decremented",
  afterBuy.data?.product?.stock === 1,
  `stock=${afterBuy.data?.product?.stock}`,
);
check(
  "low-stock badge",
  afterBuy.data?.product?.availability === "low_stock",
  afterBuy.data?.product?.availability,
);

// 11. My purchases lists it, without access details.
const mine = await call("/api/marketplace/my-purchases", {
  token: customer.token,
});
check(
  "my purchases lists it",
  mine.data?.items?.[0]?.reference === purchase?.reference,
);
check(
  "my purchases has no access details",
  !JSON.stringify(mine.data).includes("pass-"),
);

// 12. Access details are served to the OWNER…
const access = await call(
  `/api/marketplace/my-purchases/${purchase?.id}/access`,
  { token: customer.token },
);
check(
  "owner gets access details",
  access.status === 200 && /pass-/.test(access.data?.accessDetails || ""),
  `${access.status}`,
);

// 13. …and refused to anybody else (reported as not found, not forbidden).
const other = await signUp("other");
const stolen = await call(
  `/api/marketplace/my-purchases/${purchase?.id}/access`,
  { token: other.token },
);
check("non-owner refused", stolen.status === 404, `${stolen.status}`);

// 14. Second buyer takes the last unit; the third purchase is OUT_OF_STOCK.
db.prepare(
  "UPDATE users SET wallet_balance = wallet_balance + 10000 WHERE id = (SELECT id FROM users WHERE email = ?)",
).run(other.email);
const last = await call("/api/marketplace/purchase", {
  method: "POST",
  token: other.token,
  body: { productId: product.id },
});
check("second buyer gets last unit", last.status === 201, `${last.status}`);
const third = await call("/api/marketplace/purchase", {
  method: "POST",
  token: customer.token,
  body: { productId: product.id },
});
check(
  "out of stock refused",
  third.status === 409 && third.data?.error === "OUT_OF_STOCK",
  `${third.status} ${third.data?.error}`,
);

// 15. Admin summary reflects the sales.
const adminList = await call(
  `/api/admin/marketplace/products?search=QA%20WhatsApp%20aged%20${stamp}`,
  { token: adminToken },
);
const adminProduct = adminList.data?.items?.[0];
check(
  "admin sees 2 sales / ₦3,000",
  adminProduct?.soldCount === 2 && adminProduct?.revenue === 3000,
  `sold=${adminProduct?.soldCount} revenue=${adminProduct?.revenue}`,
);
check(
  "admin sees out of stock",
  adminProduct?.availability === "out_of_stock",
  adminProduct?.availability,
);
check(
  "admin summary revenue",
  adminList.data?.summary?.revenue >= 3000,
  `${adminList.data?.summary?.revenue}`,
);

// 16. Admin can price-edit and add stock; the new price applies to new stock.
const edited = await call(`/api/admin/marketplace/products/${product.id}`, {
  method: "PUT",
  token: adminToken,
  body: { price: 2000 },
});
check(
  "price edit",
  edited.data?.product?.price === 2000,
  `${edited.data?.product?.price}`,
);
const restocked = await call(
  `/api/admin/marketplace/products/${product.id}/stock`,
  {
    method: "POST",
    token: adminToken,
    body: { accessDetails: "user3@example.test : pass-three" },
  },
);
check(
  "restock",
  restocked.data?.product?.stock === 1 &&
    restocked.data?.product?.availability === "low_stock",
);

const boughtAgain = await call("/api/marketplace/purchase", {
  method: "POST",
  token: customer.token,
  body: { productId: product.id },
});
check(
  "new purchase uses new price",
  boughtAgain.data?.purchase?.amount === 2000,
  `${boughtAgain.data?.purchase?.amount}`,
);

// 17. Purchase history per product.
const history = await call(
  `/api/admin/marketplace/products/${product.id}/purchases`,
  { token: adminToken },
);
check(
  "admin purchase history",
  history.data?.items?.length === 3,
  `${history.data?.items?.length}`,
);

// ---- cleanup: purchases keep the product, so delete must DISABLE ----------
const del = await call(`/api/admin/marketplace/products/${product.id}`, {
  method: "DELETE",
  token: adminToken,
});
check(
  "delete with sales disables instead",
  del.data?.removed === false && del.data?.disabled === true,
  JSON.stringify(del.data),
);

db.prepare(
  "UPDATE marketplace_products SET status = 'disabled' WHERE id = ?",
).run(product.id);
const publicAfter = await call("/api/marketplace/products");
check(
  "disabled product hidden from buyers",
  !publicAfter.data?.items?.some((p) => p.id === product.id),
);

// remove the fixture rows so the database is left as it was found
db.pragma("foreign_keys = OFF");
db.prepare("DELETE FROM marketplace_stock WHERE product_id = ?").run(
  product.id,
);
db.prepare("DELETE FROM marketplace_purchases WHERE product_id = ?").run(
  product.id,
);
db.prepare("DELETE FROM marketplace_products WHERE id = ?").run(product.id);
db.prepare(
  "DELETE FROM wallet_ledger WHERE user_id IN (SELECT id FROM users WHERE email LIKE ?)",
).run(`mkt-%-${stamp}@example.test`);
db.prepare(
  "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email LIKE ?)",
).run(`mkt-%-${stamp}@example.test`);
db.prepare("DELETE FROM users WHERE email LIKE ?").run(
  `mkt-%-${stamp}@example.test`,
);
db.pragma("foreign_keys = ON");
db.close();

console.log(RESULTS.join("\n"));
console.log(
  `\n${failures === 0 ? "ALL PASSED" : `${failures} FAILED`} (${RESULTS.length} checks)`,
);
process.exit(failures === 0 ? 0 : 1);
