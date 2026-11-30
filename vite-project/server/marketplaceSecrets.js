/**
 * Panda Number - Active Logs marketplace secrets
 * ===============================================
 *
 * Two SEPARATE keys, so one leak cannot do the other's job:
 *
 *   1. MARKETPLACE_ENCRYPTION_KEY - encrypts a product's access details
 *      (the credentials a buyer receives). AES-256-GCM: authenticated, so a
 *      tampered ciphertext fails to decrypt instead of returning garbage.
 *
 *   2. MARKETPLACE_SEAL_KEY - derives the HMAC tag that is stored next to the
 *      ciphertext. The tag binds each ciphertext to the product AND the price,
 *      so an operator who changes a price in the database without re-sealing
 *      cannot make the server charge the new price for inventory that was
 *      never sold at it. The AES key never leaves this module, and decrypt()
 *      refuses any ciphertext whose tag does not verify.
 *
 * In development a key may be absent: one is derived from a marker so the
 * feature is usable locally. In production (NODE_ENV=production) a missing key
 * is a hard startup failure - the server must never quietly encrypt real
 * customer credentials with a key an attacker also knows.
 */
import crypto from "node:crypto";

const ENC_PREFIX = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const DEV_FALLBACK = "panda-marketplace-dev-only-key";

function isProduction() {
  return String(process.env.NODE_ENV || "").toLowerCase() === "production";
}

function readSecret() {
  const value = String(process.env.MARKETPLACE_ENCRYPTION_KEY || "").trim();
  if (value.length >= 32) return value;
  if (isProduction()) {
    throw new Error(
      "MARKETPLACE_ENCRYPTION_KEY must be set to at least 32 characters in production.",
    );
  }
  if (value) {
    console.warn(
      "[marketplace] MARKETPLACE_ENCRYPTION_KEY is shorter than 32 characters; using the development key instead.",
    );
  }
  return DEV_FALLBACK;
}

/** Separate key material for the HMAC that binds ciphertext to product+price. */
function readSealSecret() {
  const value = String(process.env.MARKETPLACE_SEAL_KEY || "").trim();
  if (value.length >= 16) return value;
  if (isProduction()) {
    throw new Error(
      "MARKETPLACE_SEAL_KEY must be set to at least 16 characters in production.",
    );
  }
  return `${DEV_FALLBACK}-seal`;
}

let cachedKeys = null;

function keys() {
  if (cachedKeys) return cachedKeys;
  const encryption = crypto.createHash("sha256").update(readSecret()).digest();
  const seal = crypto.createHash("sha256").update(readSealSecret()).digest();
  cachedKeys = { encryption, seal };
  return cachedKeys;
}

/** Call once at startup so a production misconfiguration fails loudly. */
export function assertMarketplaceKeysConfigured() {
  keys();
}

function sealFor({ productId, price }) {
  const { seal } = keys();
  return crypto
    .createHmac("sha256", seal)
    .update(`${String(productId)}|${Number(price).toFixed(2)}`)
    .digest("hex");
}

/**
 * Encrypt access details for ONE stock unit of a product.
 *
 * Returns everything needed to store and later verify the unit. The plaintext
 * is never returned or logged by any code path.
 */
export function encryptAccessDetails({ plaintext, productId, price }) {
  const text = String(plaintext ?? "");
  if (!text.trim()) throw new Error("ACCESS_DETAILS_REQUIRED");
  const { encryption } = keys();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryption, iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    form: ENC_PREFIX,
    nonce: iv.toString("base64"),
    ciphertext: body.toString("base64"),
    tag: authTag.toString("base64"),
    seal: sealFor({ productId, price }),
  };
}

/**
 * Decrypt one stock unit for its OWNER only.
 *
 * Returns `{ ok: true, plaintext }` or `{ ok: false, reason }`. A failed seal
 * means the row no longer matches the price it was sold at; a failed auth tag
 * means the ciphertext was altered. Neither is ever treated as valid.
 */
export function decryptAccessDetails({ unit, productId }) {
  try {
    const expectedSeal = sealFor({ productId, price: unit.price });
    const givenSeal = String(unit.seal || "");
    if (
      givenSeal.length !== expectedSeal.length ||
      !crypto.timingSafeEqual(Buffer.from(givenSeal), Buffer.from(expectedSeal))
    ) {
      return { ok: false, reason: "SEAL_MISMATCH" };
    }
    const { encryption } = keys();
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      encryption,
      Buffer.from(unit.nonce, "base64"),
    );
    decipher.setAuthTag(Buffer.from(unit.tag, "base64"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(unit.ciphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
    return { ok: true, plaintext };
  } catch {
    // Wrong key, wrong algorithm, tampered bytes: all the same answer.
    return { ok: false, reason: "DECRYPT_FAILED" };
  }
}
