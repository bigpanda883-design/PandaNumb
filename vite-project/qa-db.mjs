const db = (await import("./server/db.js")).default;
console.log("ledger totals:", db.prepare("SELECT kind, reason, COUNT(*) AS c, SUM(amount) AS s FROM wallet_ledger GROUP BY kind, reason").all());
console.log("marketplace:", db.prepare("SELECT COUNT(*) AS c, SUM(amount) AS s FROM marketplace_purchases").get());
console.log("debits:", db.prepare("SELECT reason, reference, amount, metadata, created_at FROM wallet_ledger WHERE kind = 'debit'").all());
console.log("columns:", db.prepare("PRAGMA table_info(marketplace_purchases)").all().map((c) => c.name));
