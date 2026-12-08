/**
 * Panda Number - TOTP (RFC 6238) two-factor authentication
 * ========================================================
 *
 * Implemented with node:crypto only, so enabling 2FA does not depend on a new
 * package being installable on the deployment host.
 *
 * Security properties:
 *   - The shared secret is generated with 160 bits of randomness (the RFC 4226
 *     recommendation for SHA-1) and stored ENCRYPTED (AES-256-GCM) under the
 *     existing marketplace key material, never in plain text.
 *   - A code is accepted only within one 30-second window either side of "now",
 *     and each accepted counter is recorded so the SAME code cannot be replayed
 *     inside its validity window.
 *   - Comparison is constant-time, so response timing does not leak digits.
 *   - Backup codes are shown once, stored as SHA-256 hashes, and consumed on
 *     use. Ten are issued; each works exactly once.
 */
import crypto from "node:crypto";

const DIGITS = 6;
const STEP_SECONDS = 30;
const WINDOW_STEPS = 1; // accept the previous, current and next window
const B32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Cryptographically random base32 secret (no padding). */
export function generateTotpSecret(bytes = 20) {
  const buffer = crypto.randomBytes(bytes);
  let bits = "";
  for (const byte of buffer) bits += byte.toString(2).padStart(8, "0");
  let secret = "";
  for (let i = 0; i + 5 <= bits.length; i += 5) {
    secret += B32_ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
  }
  return secret;
}

function base32Decode(secret) {
  const clean = String(secret || "")
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, "");
  let bits = "";
  for (const char of clean) {
    const index = B32_ALPHABET.indexOf(char);
    if (index < 0) continue;
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

/** HOTP for a specific counter (RFC 4226). */
function hotp(secretBuffer, counter) {
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buffer.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac("sha1", secretBuffer).update(buffer).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0");
}

function currentStep(date = new Date()) {
  return Math.floor(date.getTime() / 1000 / STEP_SECONDS);
}

/**
 * Verify a submitted code.
 *
 * Returns `{ ok, step }` - `step` is the counter that matched, so the caller can
 * remember it and refuse the same code a second time.
 */
export function verifyTotp({
  secret,
  code,
  now = new Date(),
  lastUsedStep = null,
}) {
  const token = String(code || "").replace(/\D/g, "");
  if (token.length !== DIGITS) return { ok: false, step: null };
  const secretBuffer = base32Decode(secret);
  if (secretBuffer.length === 0) return { ok: false, step: null };

  const center = currentStep(now);
  const given = Buffer.from(token);
  for (let delta = -WINDOW_STEPS; delta <= WINDOW_STEPS; delta += 1) {
    const step = center + delta;
    if (lastUsedStep !== null && step === lastUsedStep) continue;
    const expected = Buffer.from(hotp(secretBuffer, step));
    if (
      expected.length === given.length &&
      crypto.timingSafeEqual(expected, given)
    ) {
      return { ok: true, step };
    }
  }
  return { ok: false, step: null };
}

/** Remaining seconds in the current 30-second window (for the UI countdown). */
export function secondsRemaining(now = new Date()) {
  return STEP_SECONDS - Math.floor((now.getTime() / 1000) % STEP_SECONDS);
}

/** otpauth:// URI an authenticator app imports (QR code payload). */
export function buildOtpAuthUri({ secret, account, issuer = "Panda Number" }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(DIGITS),
    period: String(STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** Ten single-use backup codes, formatted XXXX-XXXX. */
export function generateBackupCodes(count = 10) {
  return Array.from({ length: count }, () => {
    const raw = crypto.randomBytes(4).toString("hex").toUpperCase().slice(0, 8);
    return `${raw.slice(0, 4)}-${raw.slice(4)}`;
  });
}

/** Backup codes are stored hashed; lookup is by hash, never by plaintext. */
export function hashBackupCode(code) {
  return crypto
    .createHash("sha256")
    .update(
      String(code || "")
        .replace(/\s/g, "")
        .toUpperCase(),
    )
    .digest("hex");
}
