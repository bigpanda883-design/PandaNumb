import Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";

const db = new Database(path.resolve("server/data/panda.db"));
db.pragma("foreign_keys = ON");

const id = "6652d85e-cea6-455f-af60-846b03d63e0b";
db.prepare(
  "UPDATE users SET role = 'super_admin', email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?",
).run(new Date().toISOString(), id);
console.table(
  db.prepare("SELECT id, email, role, email_verified_at FROM users").all(),
);

// The client marks a customer email-blocked on this device; the QA browser is a
// fresh profile, so nothing to clear there.
console.log(fs.existsSync("server/data/panda.db") ? "db ok" : "db missing");
