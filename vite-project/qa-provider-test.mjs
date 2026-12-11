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

const stamp = Date.now();
const email = `qa.provider.${stamp}@example.com`;
const password = "PandA#1234";
console.log("1) signup", email);
const signup = await call("/api/auth/register", {
  method: "POST",
  body: {
    fullName: "QA Provider",
    email,
    phone: `080${String(stamp).slice(-8)}`,
    password,
  },
});
console.log("   ->", signup.status, Object.keys(signup.json));
let token = signup.json.token;
if (!token) {
  const login = await call("/api/auth/login", {
    method: "POST",
    body: { email, password },
  });
  console.log("   login ->", login.status);
  token = login.json.token;
}
console.log("   token:", token ? "yes" : "NO");

const me = await call("/api/auth/me", { token });
console.log(
  "2) me",
  me.status,
  me.json?.user?.email,
  "balance",
  me.json?.user?.walletBalance,
);

console.log("2b) unauth purchase (should be 401)");
const anon = await call("/api/marketplace/accounts/purchase", {
  method: "POST",
  body: { serviceId: 53099, quantity: 1 },
});
console.log("   ->", anon.status, anon.json?.error);

console.log("3) insufficient funds purchase (should be 402)");
const poor = await call("/api/marketplace/accounts/purchase", {
  method: "POST",
  token,
  key: `poor-${stamp}`,
  body: { serviceId: 53099, quantity: 1 },
});
console.log("   ->", poor.status, poor.json?.error, poor.json?.message);

console.log("4) invalid service (should be 404)");
const bad = await call("/api/marketplace/accounts/purchase", {
  method: "POST",
  token,
  key: `bad-${stamp}`,
  body: { serviceId: 999999999, quantity: 1 },
});
console.log("   ->", bad.status, bad.json?.error, bad.json?.message);

console.log("5) invalid quantity (should be 400)");
const badq = await call("/api/marketplace/accounts/purchase", {
  method: "POST",
  token,
  key: `badq-${stamp}`,
  body: { serviceId: 53099, quantity: 0 },
});
console.log("   ->", badq.status, badq.json?.error, badq.json?.message);
