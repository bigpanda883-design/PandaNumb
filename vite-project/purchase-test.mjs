/**
 * End-to-end purchase test against the REAL backend + provider.
 * Creates a fresh test user, funds the wallet via the ledger, then buys a
 * Telegram number through /api/numbers/purchase and checks: voucher choice,
 * price, wallet debit, transaction record, idempotent replay and insufficient
 * funds. Writes results to purchase-test.txt.
 */
import { writeFileSync } from "node:fs";
import db, { creditWallet, LEDGER_REASONS, getUserById } from "./server/db.js";

const BASE = "http://127.0.0.1:8787";
const lines = [];
const log = (label, value) =>
  lines.push(
    `== ${label}\n${typeof value === "string" ? value : JSON.stringify(value, null, 1)}\n`,
  );

const password = "StrongPass1!";
const email = `e2e${Date.now()}@example.com`;

const reg = await fetch(`${BASE}/api/auth/signup`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    fullName: "Probe Buyer",
    email,
    phone: "+23480" + String(Date.now()).slice(-7),
    password,
  }),
});
const regBody = await reg.json();
log("signup", {
  status: reg.status,
  user: regBody.user?.id,
  error: regBody.error,
  message: regBody.message,
});
if (!regBody.token) {
  writeFileSync("purchase-test.txt", lines.join("\n"), "utf8");
  process.exit(0);
}
const token = regBody.token;
const userId = regBody.user?.id;
const auth = { Authorization: `Bearer ${token}` };

// Default state: no money. Buying must be refused BEFORE a number is issued.
const poor = await fetch(`${BASE}/api/numbers/purchase`, {
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json" },
  body: JSON.stringify({
    serviceId: "telegram",
    countryCode: "US",
    countrySlug: "usa",
    variantId: "virtual8",
  }),
});
log("purchase with ₦0 wallet", {
  status: poor.status,
  body: await poor.json(),
});

// Fund the wallet through the real ledger (the same call NeuraPay uses).
creditWallet({
  userId,
  amount: 10000,
  reason: "deposit",
  reference: `e2e-${Date.now()}`,
  metadata: { test: true },
});
log("balance after funding", getUserById(userId).walletBalance);

const idem = `e2e-key-${Date.now()}`;
const buy = async (label, key) =>
  fetch(`${BASE}/api/numbers/purchase`, {
    method: "POST",
    headers: {
      ...auth,
      "Content-Type": "application/json",
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    body: JSON.stringify({
      serviceId: "telegram",
      countryCode: "US",
      countrySlug: "usa",
      // Ask for 28: the server should accept it (it is available) - or fail
      // over to 8 if 28 is genuinely unavailable, never to another country.
      variantId: "virtual28",
    }),
  });

const first = await buy("first", idem);
const firstBody = await first.json();
log("purchase telegram (request 28)", {
  status: first.status,
  number: firstBody.number && {
    number: firstBody.number.number,
    service: firstBody.number.service,
    country: firstBody.number.countryName,
    priceValue: firstBody.number.priceValue,
    variantId: firstBody.number.variantId,
    requested: firstBody.number.requestedVariantId,
    providerCost: firstBody.number.providerCost,
  },
  balance: firstBody.balance,
  voucher: firstBody.voucher,
  voucherChanged: firstBody.voucherChanged,
  transaction: firstBody.transaction && {
    title: firstBody.transaction.title,
    amount: firstBody.transaction.amount,
  },
  error: firstBody.error,
  message: firstBody.message,
});

// Same idempotency key: must replay, never buy a second number.
const replay = await buy("replay", idem);
const replayBody = await replay.json();
log("replay same idempotency key", {
  status: replay.status,
  sameNumber:
    replayBody.number?.number === firstBody.number?.number &&
    firstBody.number?.number !== undefined,
  balance: replayBody.balance,
});

const wallet = db
  .prepare(
    "SELECT COUNT(*) AS c FROM wallet_ledger WHERE user_id = ? AND reason = ?",
  )
  .get(userId, LEDGER_REASONS.PURCHASE);
log("wallet debits written", wallet.c);

const after = getUserById(userId);
log("final state", {
  balance: after.walletBalance,
  numbers: after.numbers.length,
  purchasesRecorded: after.transactions.filter((t) => t.type === "purchase")
    .length,
});

writeFileSync("purchase-test.txt", lines.join("\n"), "utf8");
console.log("done");
process.exit(0);



