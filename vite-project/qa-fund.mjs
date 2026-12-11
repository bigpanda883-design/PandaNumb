import db, { creditWallet } from "./server/db.js";

const email = process.argv[2];
const amount = Number(process.argv[3] || 500);
const user = db
  .prepare("SELECT id, email, wallet_balance FROM users WHERE email = ?")
  .get(email);
if (!user) {
  console.log("no user", email);
  process.exit(1);
}
const result = creditWallet({
  userId: user.id,
  amount,
  reason: "adjustment",
  reference: `qa-fund-${Date.now()}`,
  metadata: { note: "local QA top-up" },
});
console.log(user.email, "balance", result.balance);
