const BASE = "http://127.0.0.1:8787";

async function login(email, password) {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const d = await r.json();
  return d.token;
}

async function call(token, path, opts = {}) {
  const r = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
  });
  const text = await r.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text.slice(0, 300);
  }
  return { status: r.status, body };
}

const admin = await login(process.env.QA_ADMIN_EMAIL || "admin@panda.test", process.env.QA_ADMIN_PASSWORD || "PandaAdmin!2026");
console.log("admin token:", Boolean(admin));

const analytics = await call(admin, "/api/admin/dashboard/analytics?days=14");
console.log("analytics", analytics.status, JSON.stringify(analytics.body?.revenue));
console.log("users", JSON.stringify(analytics.body?.users), "purchases", JSON.stringify(analytics.body?.purchases));
console.log("series", analytics.body?.series?.length, JSON.stringify(analytics.body?.series?.slice(-3)));
console.log("recent", analytics.body?.recentTransactions?.length);

const tickets = await call(admin, "/api/admin/support/tickets");
console.log("tickets", tickets.status, JSON.stringify(tickets.body?.counts), tickets.body?.total);

const pwd = await call(admin, "/api/admin/settings/password", {
  method: "POST",
  body: JSON.stringify({ currentPassword: "wrong-pass", newPassword: "Another!2026x", confirmPassword: "Another!2026x" }),
});
console.log("password wrong-current ->", pwd.status, pwd.body?.error);

const logs = await call(admin, "/api/admin/activity-logs?limit=3");
console.log("logs", logs.status, JSON.stringify(logs.body?.stats), logs.body?.items?.map((i) => i.action));
