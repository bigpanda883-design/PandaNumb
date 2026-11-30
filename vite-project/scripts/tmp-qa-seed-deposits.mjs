/**
 * QA fixture for the Overview page: spreads CREDITED deposits over the last 7
 * days for ONE throwaway account (overview.qa@panda.test). Deleted afterwards
 * by tmp-qa-cleanup.mjs.
 */
import Database from "better-sqlite3";
import crypto from "node:crypto";
import path from "node:path";

const db = new Database(path.resolve("server/data/panda.db"));
db.pragma("foreign_keys = ON");

const user = db
  .prepare("SELECT id FROM users WHERE email = 'overview.qa@panda.test'")
  .get();
if (!user) throw new Error("QA user missing");

const cols = db
  .prepare("PRAGMA table_info(deposits)")
  .all()
  .map((c) => c.name);
console.log("deposits columns:", cols.join(", "));

// Realistic shape: a quiet start, a spike mid-week, today's money.
const pattern = [12000, 45000, 8000, 76000, 22000, 54000, 32000];
const names = [
  "Ade Okafor",
  "Chidi Eze",
  "Femi Balogun",
  "Ngozi Ibe",
  "Tunde Aliyu",
  "Ify Obi",
  "Sola Ade",
];
let inserted = 0;

const insert = db.prepare(
  `INSERT INTO deposits (id, user_id, provider, mode, flw_transaction_id, flw_ref,
     tx_ref, amount, currency, status, provider_status, payer_name, narration,
     credited_at, created_at, updated_at)
   VALUES (@id, @userId, 'neurapay', 'test', @tx, @ref, @ref, @amount, 'NGN',
     'CREDITED', 'SUCCESSFUL', @payer, 'QA overview fixture', @at, @at, @at)`,
);

const run = db.transaction(() => {
  pattern.forEach((amount, dayIndex) => {
    const day = new Date();
    day.setHours(9 + dayIndex, 15, 0, 0);
    day.setDate(day.getDate() - (pattern.length - 1 - dayIndex));
    const at = day.toISOString();
    const ref = `QAOVW${dayIndex}${crypto.randomBytes(2).toString("hex")}`;
    insert.run({
      id: crypto.randomUUID(),
      userId: user.id,
      tx: `qa-tx-${dayIndex}`,
      ref,
      amount,
      at,
      payer: names[dayIndex % names.length],
    });
    inserted += 1;
  });
});
run();

console.log("inserted deposits:", inserted);
console.log(
  db.prepare("SELECT total FROM (SELECT COUNT(*) total FROM deposits)").get(),
);
