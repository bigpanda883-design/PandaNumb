// Creates a QA customer in the LOCAL dev database so the marketplace purchase
// flow can be exercised in a browser. Touches no application code and no
// production data.
import bcrypt from "bcryptjs";
import { createUser, getUserByEmail, creditWallet } from "./server/db.js";

const email = "qa-buyer@panda.test";
const password = "PandaQa!2026";

let user = getUserByEmail(email);
if (!user) {
  const hash = await bcrypt.hash(password, 12);
  user = createUser({
    name: "QA Buyer",
    email,
    phone: "08000000001",
    passwordHash: hash,
    role: "customer",
    permissions: {},
  });
  console.log("created", email);
} else {
  console.log("already exists", email);
}

try {
  const result = creditWallet({
    userId: user.id,
    amount: 50000,
    reason: "adjustment",
    reference: `qa-seed-${Date.now()}`,
    metadata: { kind: "qa-seed" },
  });
  console.log("wallet balance", result.balance);
} catch (error) {
  console.log("credit failed:", error.message);
}
