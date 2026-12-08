const db = (await import("./server/db.js")).default;
const rows = db
  .prepare(
    "SELECT user_id, kind, reason, amount, reference, metadata, created_at FROM wallet_ledger ORDER BY created_at DESC",
  )
  .all();
for (const r of rows) console.log(JSON.stringify(r));
const analytics = (await import("./server/db.js")).getAdminDashboardAnalytics({
  days: 14,
});
console.log("revenue", analytics.revenue);
console.log(
  "series",
  analytics.series.map((s) => [s.date, s.revenue]).filter(([, v]) => v > 0),
);
