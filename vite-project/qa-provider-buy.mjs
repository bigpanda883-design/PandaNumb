const BASE = "http://127.0.0.1:8791";
async function call(path, { method = "GET", body, token, key } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (key) headers["Idempotency-Key"] = key;
  const r = await fetch(BASE + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: r.status, json };
}
const email = "qa.provider.1796911991142@example.com";
const password = "PandA#1234";
const login = await call("/api/auth/login", {
  method: "POST",
  body: { email, password },
});
const token = login.json.token;
console.log("login", login.status);

const key = `buy-${Date.now()}`;
console.log("\nA) purchase account 53099 x1");
const buy = await call("/api/marketplace/accounts/purchase", {
  method: "POST",
  token,
  key,
  body: { serviceId: 53099, quantity: 1 },
});
console.log("   ->", buy.status, JSON.stringify(buy.json).slice(0, 900));

console.log(
  "\nB) duplicate purchase with SAME idempotency key (must replay, no 2nd charge)",
);
const dup = await call("/api/marketplace/accounts/purchase", {
  method: "POST",
  token,
  key,
  body: { serviceId: 53099, quantity: 1 },
});
console.log(
  "   ->",
  dup.status,
  "replayed:",
  dup.json?.replayed,
  "ref:",
  dup.json?.order?.reference,
  "balance:",
  dup.json?.balance,
);

console.log("\nC) my account orders");
const orders = await call("/api/marketplace/accounts/orders", { token });
console.log("   ->", orders.status, "total", orders.json?.total);
console.log(
  "   items:",
  (orders.json?.items || []).map((o) => ({
    ref: o.reference,
    name: o.productName?.slice(0, 30),
    status: o.status,
    amount: o.amount,
    pid: o.providerOrderId,
  })),
);

console.log("\nD) individual order by id");
const one = orders.json.items[0];
const single = await call(`/api/marketplace/accounts/orders/${one.id}`, {
  token,
});
console.log("   ->", single.status, single.json?.order?.reference);

console.log("\nE) refresh order");
const refresh = await call(`/api/marketplace/orders/${one.id}/refresh`, {
  method: "POST",
  token,
});
console.log(
  "   ->",
  refresh.status,
  "changed:",
  refresh.json?.changed,
  "status:",
  refresh.json?.order?.status,
);

console.log("\nF) purchase Telegram 47ca... x1");
const tg = await call("/api/marketplace/telegram/purchase", {
  method: "POST",
  token,
  key: `tg-${Date.now()}`,
  body: { categoryId: "47ca7307-5466-47c3-986e-cbc0f6ba1dd9", quantity: 1 },
});
console.log("   ->", tg.status, JSON.stringify(tg.json).slice(0, 1200));

console.log("\nG) telegram orders");
const tgOrders = await call("/api/marketplace/telegram/orders", { token });
console.log(
  "   ->",
  tgOrders.status,
  "total",
  tgOrders.json?.total,
  (tgOrders.json?.items || []).map((o) => ({
    ref: o.reference,
    status: o.status,
    group: o.productGroup,
    amount: o.amount,
  })),
);

console.log("\nH) all orders (purchase history)");
const all = await call("/api/marketplace/orders", { token });
console.log("   ->", all.status, "total", all.json?.total);

console.log("\nI) balance after");
const me = await call("/api/auth/me", { token });
console.log("   -> balance", me.json?.user?.walletBalance);

console.log("\nJ) ownership: another user cannot read this order");
const stamp = Date.now();
const other = await call("/api/auth/register", {
  method: "POST",
  body: {
    fullName: "Other QA",
    email: `other.${stamp}@example.com`,
    phone: `081${String(stamp).slice(-8)}`,
    password: "PandA#1234",
  },
});
const otherToken = other.json.token;
const steal = await call(`/api/marketplace/orders/${one.id}`, {
  token: otherToken,
});
console.log("   ->", steal.status, steal.json?.error);
const stealList = await call("/api/marketplace/accounts/orders", {
  token: otherToken,
});
console.log("   other user order total:", stealList.json?.total);
