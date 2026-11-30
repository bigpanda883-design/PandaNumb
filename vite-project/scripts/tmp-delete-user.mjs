import Database from "better-sqlite3";
import path from "node:path";

const db = new Database(path.resolve("server/data/panda.db"));
db.pragma("foreign_keys = ON");
const email = process.argv[2];
const u = db.prepare("SELECT id, email FROM users WHERE email = ?").get(email);
if (u) {
  db.prepare("DELETE FROM users WHERE id = ?").run(u.id);
  console.log("deleted:", u.email);
} else {
  console.log("not found:", email);
}
console.table(db.prepare("SELECT email, role FROM users").all());
console.log("deposits:", db.prepare("SELECT COUNT(*) n FROM deposits").get().n);
