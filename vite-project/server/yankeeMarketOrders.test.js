/**
 * Provider marketplace - order, wallet and delivery tests.
 *
 * Runs against an ISOLATED throwaway SQLite database (DATA_DIR is a temp
 * directory) with a mocked `fetch`, so it never touches the real database,
 * never calls the real provider and never spends real money.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "panda-provider-test-"));
process.env.DATA_DIR = tmpDir;
process.env.YANKEE_VERIFY_API_KEY = "test-provider-key";
delete process.env.YANKEE_API_KEY;

const originalFetch = globalThis.fetch;

const dbModule = await import("./db.js");
const db = dbModule.default;
const { createUser, creditWallet, getUserById, listLedgerEntries } = dbModule;
const orders = await import("./yankeeMarketOrders.js");

const ACCOUNT_SERVICE = {
  service: 53099,
  name: "USA Facebook 2026",
  group: "Facebook",
  description: "<p>Line one<br>Line two</p>",
  min: 1,
  max: 10,
  stock: 645,
  out_of_stock: false,
  price_ngn: 3200,
};
const TELEGRAM_NUMBER = {
  id: "tg-number-1",
  label: "USA Telegram 2FA Enabled",
  country_code: "US",
  price_ngn: 2500,
  description: "Telegram number",
  available: 9,
};
const TELEGRAM_WHOLESALE = {
  id: "tg-wholesale-1",
  label: "Wholesale Open Telegram Account",
  country_code: "US",
  price_ngn: 1500,
  description: "Wholesale account",
  available: 3,
};

/** Mutable provider behaviour for each test. */
let provider = {};
function defaultProvider() {
  return {
    services: [ACCOUNT_SERVICE],
    telegram: [TELEGRAM_NUMBER, TELEGRAM_WHOLESALE],
    accountOrder: {
      ok: true,
      body: {
        order_id: "ORD-1",
        status: "completed",
        accounts: ["user@example.com:secret123:2fa-token"],
      },
    },
    telegramOrder: {
      ok: true,
      body: {
        order_id: "TG-1",
        status: "completed",
        accounts: ["tg-user:tg-pass"],
      },
    },
    accountOrderById: null,
    telegramOrders: [],
    accountOrders: [],
  };
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const p = u.pathname.replace("/api/v1", "");
  const method = (init.method || "GET").toUpperCase();
  const body = init.body ? JSON.parse(init.body) : null;
  // The API key must be sent on every provider call, from the server only.
  assert.equal(init.headers["X-Api-Key"], "test-provider-key");
  if (p === "/accounts/services")
    return jsonResponse(200, { services: provider.services });
  if (p === "/telegram/categories")
    return jsonResponse(200, { categories: provider.telegram });
  if (p === "/telegram/orders")
    return jsonResponse(200, { accounts: provider.telegramOrders });
  if (p === "/accounts/orders")
    return jsonResponse(200, { orders: provider.accountOrders });
  if (p === "/accounts/order" && method === "POST") {
    assert.deepEqual(Object.keys(body).sort(), ["quantity", "service"]);
    return provider.accountOrder.ok
      ? jsonResponse(200, provider.accountOrder.body)
      : jsonResponse(
          provider.accountOrder.status || 400,
          provider.accountOrder.body,
        );
  }
  if (p === "/telegram/order" && method === "POST") {
    assert.deepEqual(Object.keys(body).sort(), ["category_id", "qty"]);
    return provider.telegramOrder.ok
      ? jsonResponse(200, provider.telegramOrder.body)
      : jsonResponse(
          provider.telegramOrder.status || 400,
          provider.telegramOrder.body,
        );
  }
  if (p.startsWith("/accounts/orders/")) {
    if (!provider.accountOrderById)
      return jsonResponse(404, { error: "not_found" });
    return jsonResponse(200, provider.accountOrderById);
  }
  return jsonResponse(404, { error: "not_found", path: p });
};

let buyer;
let otherBuyer;

before(() => {
  buyer = createUser({
    name: "Buyer",
    email: "buyer@example.com",
    passwordHash: "x",
  });
  otherBuyer = createUser({
    name: "Other",
    email: "other@example.com",
    passwordHash: "x",
  });
  creditWallet({
    userId: buyer.id,
    amount: 100_000,
    reason: "adjustment",
    reference: "seed-buyer",
  });
  creditWallet({
    userId: otherBuyer.id,
    amount: 100_000,
    reason: "adjustment",
    reference: "seed-other",
  });
});

beforeEach(() => {
  provider = defaultProvider();
});

after(() => {
  globalThis.fetch = originalFetch;
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function balanceOf(user) {
  return Number(getUserById(user.id).walletBalance);
}

/* ------------------------------------------------------------------ catalogue */

test("account catalogue keeps the provider's own price (no markup, no discount)", async () => {
  const catalogue = await orders.listAccountCatalogue();
  assert.equal(catalogue.services.length, 1);
  const service = catalogue.services[0];
  assert.equal(service.id, "53099");
  assert.equal(service.price, 3200);
  assert.equal(service.stock, 645);
  assert.equal(service.min, 1);
  assert.equal(service.max, 10);
  // HTML in the provider description is flattened to plain text for the UI.
  assert.equal(service.description, "Line one\nLine two");
  assert.equal(service.categoryLabel, "Facebook");
});

test("Telegram catalogue separates numbers from wholesale/open accounts", async () => {
  const catalogue = await orders.listTelegramCatalogue();
  assert.equal(catalogue.categories.length, 2);
  const number = catalogue.categories.find((c) => c.id === "tg-number-1");
  const wholesale = catalogue.categories.find((c) => c.id === "tg-wholesale-1");
  assert.equal(number.product, "number");
  assert.equal(wholesale.product, "wholesale");
  assert.notEqual(number.product, wholesale.product);
  assert.deepEqual(catalogue.products.map((p) => p.id).sort(), [
    "number",
    "wholesale",
  ]);
});

/* ------------------------------------------------------------------- purchases */

test("a successful account purchase debits the provider price and delivers credentials", async () => {
  const before = balanceOf(buyer);
  const result = await orders.purchaseAccounts({
    userId: buyer.id,
    serviceId: 53099,
    quantity: 1,
    idempotencyKey: "key-success-account-1",
  });
  assert.equal(result.replayed, false);
  assert.equal(result.order.status, "completed");
  assert.equal(result.order.amount, 3200);
  assert.equal(result.order.providerOrderId, "ORD-1");
  assert.equal(distance(before - balanceOf(buyer)), 3200);
  const delivered = result.order.delivery;
  assert.ok(Array.isArray(delivered) && delivered.length === 1);
  assert.equal(delivered[0].account, "user@example.com:secret123:2fa-token");
  assert.equal(delivered[0].username, "user@example.com");
  assert.equal(delivered[0].password, "secret123");
});

function distance(value) {
  return Math.round(Number(value) * 100) / 100;
}

test("quantity multiplies the provider unit price and is validated", async () => {
  const before = balanceOf(buyer);
  const result = await orders.purchaseAccounts({
    userId: buyer.id,
    serviceId: 53099,
    quantity: 3,
    idempotencyKey: "key-success-account-3",
  });
  assert.equal(result.order.quantity, 3);
  assert.equal(result.order.amount, 9600);
  assert.equal(result.order.unitPrice, 3200);
  assert.equal(distance(before - balanceOf(buyer)), 9600);

  await assert.rejects(
    orders.purchaseAccounts({
      userId: buyer.id,
      serviceId: 53099,
      quantity: 99,
      idempotencyKey: "key-too-many",
    }),
    { code: "INVALID_QUANTITY" },
  );
  await assert.rejects(
    orders.purchaseAccounts({
      userId: buyer.id,
      serviceId: 111,
      quantity: 1,
      idempotencyKey: "key-bad-service",
    }),
    { code: "INVALID_SERVICE" },
  );
});

test("a duplicate idempotency key replays the original order and never charges twice", async () => {
  const first = await orders.purchaseAccounts({
    userId: buyer.id,
    serviceId: 53099,
    quantity: 1,
    idempotencyKey: "key-double-click-1",
  });
  const balanceAfterFirst = balanceOf(buyer);
  let calls = 0;
  const fetchImpl = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    calls += 1;
    return fetchImpl(...args);
  };
  const second = await orders.purchaseAccounts({
    userId: buyer.id,
    serviceId: 53099,
    quantity: 1,
    idempotencyKey: "key-double-click-1",
  });
  globalThis.fetch = fetchImpl;
  assert.equal(second.replayed, true);
  assert.equal(second.order.id, first.order.id);
  assert.equal(balanceOf(buyer), balanceAfterFirst);
  assert.equal(calls, 0, "a replay must not call the provider");
});

test("insufficient wallet funds are refused before any provider call", async () => {
  const poor = createUser({
    name: "Poor",
    email: "poor@example.com",
    passwordHash: "x",
  });
  creditWallet({
    userId: poor.id,
    amount: 100,
    reason: "adjustment",
    reference: "seed-poor",
  });
  let calls = 0;
  const fetchImpl = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    calls += 1;
    return fetchImpl(...args);
  };
  await assert.rejects(
    orders.purchaseAccounts({
      userId: poor.id,
      serviceId: 53099,
      quantity: 1,
      idempotencyKey: "key-poor-1",
    }),
    { code: "INSUFFICIENT_FUNDS", status: 402 },
  );
  globalThis.fetch = fetchImpl;
  assert.equal(calls, 1, "only the catalogue read happens; no order is placed");
  assert.equal(balanceOf(poor), 100);
  assert.equal(orders.listOrdersForUser(poor.id).total, 0);
});

test("a provider rejection after payment is refunded and recorded as failed", async () => {
  provider.accountOrder = {
    ok: false,
    status: 409,
    body: { error: "out_of_stock" },
  };
  const before = balanceOf(buyer);
  await assert.rejects(
    orders.purchaseAccounts({
      userId: buyer.id,
      serviceId: 53099,
      quantity: 1,
      idempotencyKey: "key-provider-reject-1",
    }),
    /refunded/i,
  );
  assert.equal(balanceOf(buyer), before, "the wallet is made whole");
  const list = orders.listOrdersForUser(buyer.id, { kind: "account" });
  const failed = list.items.find((o) => o.status === "refunded");
  assert.ok(failed, "the attempt is on the buyer's history, marked refunded");
  assert.equal(failed.delivery, null);
  const refunds = listLedgerEntries(buyer.id).filter(
    (e) => e.reason === "refund",
  );
  assert.ok(refunds.some((e) => e.reference === failed.reference));
});

test("a provider timeout is a failure, never a success, and is refunded", async () => {
  provider.accountOrder = {
    ok: false,
    status: 504,
    body: { error: "timeout" },
  };
  const before = balanceOf(buyer);
  await assert.rejects(
    orders.purchaseAccounts({
      userId: buyer.id,
      serviceId: 53099,
      quantity: 1,
      idempotencyKey: "key-timeout-1",
    }),
  );
  assert.equal(balanceOf(buyer), before);
});

test("provider balance exhaustion is reported as a provider failure, not a wallet error", async () => {
  provider.accountOrder = {
    ok: false,
    status: 409,
    body: { error: "insufficient_balance" },
  };
  const before = balanceOf(buyer);
  await assert.rejects(
    orders.purchaseAccounts({
      userId: buyer.id,
      serviceId: 53099,
      quantity: 1,
      idempotencyKey: "key-provider-balance-1",
    }),
    { code: "PROVIDER_BALANCE_LOW" },
  );
  assert.equal(balanceOf(buyer), before);
});

test("a processing order shows no credentials and becomes completed after refresh", async () => {
  provider.accountOrder = {
    ok: true,
    body: { order_id: "ORD-PROC", status: "processing" },
  };
  const created = await orders.purchaseAccounts({
    userId: buyer.id,
    serviceId: 53099,
    quantity: 1,
    idempotencyKey: "key-processing-1",
  });
  assert.equal(created.order.status, "processing");
  assert.equal(created.order.statusLabel, "Processing");
  assert.equal(created.order.delivery, null);

  provider.accountOrderById = {
    order_id: "ORD-PROC",
    status: "completed",
    accounts: ["late@example.com:latepass"],
  };
  const refreshed = await orders.refreshOrder({
    userId: buyer.id,
    orderId: created.order.id,
  });
  assert.equal(refreshed.changed, true);
  assert.equal(refreshed.order.status, "completed");
  assert.equal(
    refreshed.order.delivery[0].account,
    "late@example.com:latepass",
  );
});

test("a Telegram number and a wholesale Telegram account are bought and tracked separately", async () => {
  const numberOrder = await orders.purchaseTelegram({
    userId: buyer.id,
    categoryId: "tg-number-1",
    quantity: 1,
    idempotencyKey: "key-tg-number-1",
  });
  assert.equal(numberOrder.order.productName, TELEGRAM_NUMBER.label);
  assert.equal(
    numberOrder.order.productGroup,
    "Telegram number (verification)",
  );
  assert.equal(numberOrder.order.amount, 2500);

  provider.telegramOrder = {
    ok: true,
    body: { order_id: "TG-2", status: "completed", accounts: ["ws:pass"] },
  };
  const wholesale = await orders.purchaseTelegram({
    userId: buyer.id,
    categoryId: "tg-wholesale-1",
    quantity: 2,
    idempotencyKey: "key-tg-wholesale-1",
  });
  assert.equal(
    wholesale.order.productGroup,
    "Wholesale / open Telegram account",
  );
  assert.equal(wholesale.order.amount, 3000);

  const telegram = orders.listOrdersForUser(buyer.id, { kind: "telegram" });
  const groups = new Set(telegram.items.map((o) => o.productGroup));
  assert.ok(groups.has("Telegram number (verification)"));
  assert.ok(groups.has("Wholesale / open Telegram account"));
  const accounts = orders.listOrdersForUser(buyer.id, { kind: "account" });
  assert.ok(accounts.items.every((o) => o.kind === "account"));
});

/* ----------------------------------------------------------------- ownership */

test("a buyer can only read their own orders; another buyer's id answers 404", () => {
  const mine = orders.listOrdersForUser(buyer.id, { kind: "account" });
  assert.ok(mine.total > 0);
  const target = mine.items[0];
  assert.throws(() => orders.getOrderForUser(otherBuyer.id, target.id), {
    code: "NOT_FOUND",
    status: 404,
  });
  assert.equal(orders.listOrdersForUser(otherBuyer.id).total, 0);
  assert.equal(orders.getOrderForUser(buyer.id, target.id).id, target.id);
});

test("delivery is only exposed on completed orders", () => {
  const list = orders.listOrdersForUser(buyer.id);
  for (const order of list.items) {
    if (order.status === "completed") {
      assert.ok(Array.isArray(order.delivery) && order.delivery.length > 0);
    } else {
      assert.equal(order.delivery, null);
    }
  }
});

/* --------------------------------------------------------------------- admin */

test("admin order list includes summaries and buyer identity", () => {
  const all = orders.listAllOrdersForAdmin({});
  assert.ok(all.total > 0);
  assert.ok(all.summary.total >= all.total);
  assert.ok(all.items.every((o) => typeof o.buyerEmail === "string"));
  const telegramOnly = orders.listAllOrdersForAdmin({ kind: "telegram" });
  assert.ok(telegramOnly.items.every((o) => o.kind === "telegram"));
});
