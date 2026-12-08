/**
 * Panda Number - administrator account security
 * =============================================
 *
 * Owns everything behind /admin/security for the account that enables it:
 *
 *   admin_security      one row per administrator - encrypted TOTP secret,
 *                       backup-code hashes, whether 2FA is confirmed, the last
 *                       TOTP step that was accepted, session timeout minutes.
 *   admin_devices       trusted/seen devices, so "Manage devices" lists real
 *                       sessions rather than invented hardware.
 *   password_history    append-only record of password CHANGES (never the
 *                       password itself, and never a reversible hash of it -
 *                       only a timestamp and the actor who made the change).
 *
 * The TOTP secret is encrypted with AES-256-GCM keyed from the marketplace key
 * material, so a database dump alone cannot mint valid codes.
 */
import crypto from "node:crypto";
import db, { nowIso } from "./db.js";
import {
  buildOtpAuthUri,
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  secondsRemaining,
  verifyTotp,
} from "./totp.js";

const ENC_PREFIX = "v1";

db.exec(`
  CREATE TABLE IF NOT EXISTS admin_security (
    user_id          TEXT PRIMARY KEY,
    totp_secret_enc  TEXT NOT NULL DEFAULT '',
    totp_enabled     INTEGER NOT NULL DEFAULT 0,
    totp_confirmed_at TEXT,
    last_totp_step   INTEGER,
    backup_codes     TEXT NOT NULL DEFAULT '[]',
    session_timeout  INTEGER NOT NULL DEFAULT 30,
    login_alerts     INTEGER NOT NULL DEFAULT 1,
    updated_at       TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS password_history (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL,
    changed_by  TEXT NOT NULL DEFAULT '',
    source      TEXT NOT NULL DEFAULT 'self',
    created_at  TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_password_history_user
    ON password_history(user_id, created_at DESC);
`);

/* ------------------------------------------------------------- encryption */

// Reuses MARKETPLACE_ENCRYPTION_KEY so one secret is configured, not two. A dev
// fallback keeps local development working; production startup already refuses
// to run without the key (see marketplaceSecrets.assertMarketplaceKeysConfigured).
function encryptionKey() {
  const raw =
    String(process.env.MARKETPLACE_ENCRYPTION_KEY || "").trim() ||
    "panda-security-dev-only-key";
  return crypto.createHash("sha256").update(raw).digest();
}

function encryptSecret(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const body = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    ENC_PREFIX,
    iv.toString("base64"),
    body.toString("base64"),
    tag.toString("base64"),
  ].join(":");
}

function decryptSecret(payload) {
  try {
    const [version, ivB64, bodyB64, tagB64] = String(payload || "").split(":");
    if (version !== ENC_PREFIX) return "";
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      encryptionKey(),
      Buffer.from(ivB64, "base64"),
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(bodyB64, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return "";
  }
}

/* --------------------------------------------------------------- records */

function ensureRow(userId) {
  let row = db
    .prepare("SELECT * FROM admin_security WHERE user_id = ?")
    .get(userId);
  if (!row) {
    db.prepare(
      `INSERT INTO admin_security (user_id, updated_at) VALUES (?, ?)`,
    ).run(userId, nowIso());
    row = db
      .prepare("SELECT * FROM admin_security WHERE user_id = ?")
      .get(userId);
  }
  return row;
}

function parseCodes(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Public status - never includes the secret or the code hashes. */
export function getSecurityStatus(userId) {
  const row = ensureRow(userId);
  const codes = parseCodes(row.backup_codes);
  const devices = db
    .prepare(
      `SELECT id, user_agent, ip_address, created_at, expires_at, last_seen_at
         FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`,
    )
    .all(userId)
    .map((device) => ({
      id: device.id,
      label: describeDevice(device.user_agent),
      ipAddress: device.ip_address || "",
      lastSeenAt: device.last_seen_at || device.created_at,
      createdAt: device.created_at,
    }));
  return {
    totpEnabled: Boolean(row.totp_enabled),
    totpConfirmedAt: row.totp_confirmed_at || null,
    backupCodesRemaining: codes.filter((code) => !code.usedAt).length,
    sessionTimeoutMinutes: Number(row.session_timeout || 30),
    loginAlerts: Boolean(row.login_alerts),
    devices,
  };
}

function describeDevice(userAgent) {
  const ua = String(userAgent || "");
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Chrome\//.test(ua)
      ? "Chrome"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Mac OS X/.test(ua)
      ? "macOS"
      : /Android/.test(ua)
        ? "Android"
        : /iPhone|iPad/.test(ua)
          ? "iOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "Unknown device";
  return ua ? `${browser} on ${os}` : "Unknown device";
}

/* ---------------------------------------------------------- 2FA lifecycle */

/**
 * Start enrollment. Generates a fresh secret and returns it ONCE, inside the
 * otpauth URI the authenticator app scans. 2FA is NOT enabled until a code is
 * verified, so an abandoned setup can never lock the administrator out.
 */
export function beginTotpSetup(userId, accountEmail) {
  const secret = generateTotpSecret();
  const row = ensureRow(userId);
  db.prepare(
    `UPDATE admin_security
        SET totp_secret_enc = ?, totp_enabled = 0, totp_confirmed_at = NULL,
            last_totp_step = NULL, updated_at = ?
      WHERE user_id = ?`,
  ).run(encryptSecret(secret), nowIso(), userId);
  return {
    secret,
    otpauthUri: buildOtpAuthUri({ secret, account: accountEmail }),
    expiresInSeconds: secondsRemaining(),
    previousState: Boolean(row.totp_enabled),
  };
}

/**
 * Confirm enrollment with a code from the app. On success 2FA becomes active and
 * the ONE-TIME backup codes are returned - they are not retrievable later.
 */
export function confirmTotpSetup({ userId, code }) {
  const row = ensureRow(userId);
  const secret = decryptSecret(row.totp_secret_enc);
  if (!secret) {
    throw securityError(
      400,
      "NO_SETUP",
      "Start the authenticator setup again.",
    );
  }
  const result = verifyTotp({ secret, code });
  if (!result.ok) {
    throw securityError(
      400,
      "INVALID_CODE",
      "That code did not match. Check the app's clock and try the current code.",
    );
  }
  const codes = generateBackupCodes();
  const stored = codes.map((value) => ({
    hash: hashBackupCode(value),
    usedAt: null,
  }));
  db.prepare(
    `UPDATE admin_security
        SET totp_enabled = 1, totp_confirmed_at = ?, last_totp_step = ?,
            backup_codes = ?, updated_at = ?
      WHERE user_id = ?`,
  ).run(nowIso(), result.step, JSON.stringify(stored), nowIso(), userId);
  return { backupCodes: codes, enabled: true };
}

/** Turn 2FA off. Requires a CURRENT valid code (or a backup code). */
export function disableTotp({ userId, code }) {
  const row = ensureRow(userId);
  if (!row.totp_enabled) return { enabled: false };
  if (!verifySecondFactor({ userId, code }).ok) {
    throw securityError(
      400,
      "INVALID_CODE",
      "Enter a current authenticator code to turn off 2FA.",
    );
  }
  db.prepare(
    `UPDATE admin_security
        SET totp_enabled = 0, totp_secret_enc = '', backup_codes = '[]',
            last_totp_step = NULL, updated_at = ?
      WHERE user_id = ?`,
  ).run(nowIso(), userId);
  return { enabled: false };
}

/** Issue a fresh set of backup codes (invalidates the old ones). */
export function regenerateBackupCodes({ userId, code }) {
  const row = ensureRow(userId);
  if (!row.totp_enabled) {
    throw securityError(400, "NOT_ENABLED", "Enable 2FA first.");
  }
  if (!verifySecondFactor({ userId, code }).ok) {
    throw securityError(400, "INVALID_CODE", "Enter a current code first.");
  }
  const codes = generateBackupCodes();
  db.prepare(
    "UPDATE admin_security SET backup_codes = ?, updated_at = ? WHERE user_id = ?",
  ).run(
    JSON.stringify(
      codes.map((value) => ({ hash: hashBackupCode(value), usedAt: null })),
    ),
    nowIso(),
    userId,
  );
  return { backupCodes: codes };
}

/**
 * Check a second factor (TOTP code or unused backup code).
 * Returns `{ ok, method }` - it never throws for a wrong code.
 */
export function verifySecondFactor({ userId, code }) {
  const row = ensureRow(userId);
  if (!row.totp_enabled)
    return { ok: true, method: "disabled", required: false };

  const value = String(code || "").trim();
  const secret = decryptSecret(row.totp_secret_enc);
  const totp = verifyTotp({
    secret,
    code: value,
    lastUsedStep: row.last_totp_step,
  });
  if (totp.ok) {
    // Burn this step so the same 6-digit code cannot be submitted twice.
    db.prepare(
      "UPDATE admin_security SET last_totp_step = ? WHERE user_id = ?",
    ).run(totp.step, userId);
    return { ok: true, method: "totp", required: true };
  }

  // Fall back to a one-time backup code.
  if (value.replace(/[^A-Za-z0-9]/g, "").length >= 8) {
    const hash = hashBackupCode(value);
    const codes = parseCodes(row.backup_codes);
    const index = codes.findIndex(
      (entry) => entry.hash === hash && !entry.usedAt,
    );
    if (index >= 0) {
      codes[index] = { ...codes[index], usedAt: nowIso() };
      db.prepare(
        "UPDATE admin_security SET backup_codes = ? WHERE user_id = ?",
      ).run(JSON.stringify(codes), userId);
      return { ok: true, method: "backup", required: true };
    }
  }
  return { ok: false, method: "none", required: true };
}

/** Called at login: is a second factor required for this account? */
export function isTotpEnabled(userId) {
  const row = db
    .prepare("SELECT totp_enabled FROM admin_security WHERE user_id = ?")
    .get(userId);
  return Boolean(row?.totp_enabled);
}

/* ------------------------------------------------------ password history */

/** Record that a password CHANGED. No password material is stored here. */
export function recordPasswordChange({
  userId,
  changedBy = "",
  source = "self",
}) {
  const recent = db
    .prepare(
      "SELECT created_at FROM password_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 1",
    )
    .get(userId);
  // A change made twice within the same minute is the same event reported twice.
  if (recent && Date.now() - new Date(recent.created_at).getTime() < 60_000) {
    return;
  }
  db.prepare(
    `INSERT INTO password_history (id, user_id, changed_by, source, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(crypto.randomUUID(), userId, changedBy || userId, source, nowIso());
}

export function listPasswordHistory(userId, limit = 10) {
  return db
    .prepare(
      `SELECT * FROM password_history WHERE user_id = ?
        ORDER BY created_at DESC LIMIT ?`,
    )
    .all(userId, Math.min(Number(limit) || 10, 50))
    .map((row) => ({
      id: row.id,
      source: row.source,
      changedAt: row.created_at,
    }));
}

/* --------------------------------------------------------------- settings */

export function updateSecuritySettings({
  userId,
  sessionTimeoutMinutes,
  loginAlerts,
}) {
  const row = ensureRow(userId);
  const timeout =
    sessionTimeoutMinutes === undefined
      ? Number(row.session_timeout || 30)
      : Math.min(Math.max(Number(sessionTimeoutMinutes) || 30, 5), 480);
  const alerts =
    loginAlerts === undefined
      ? Number(row.login_alerts || 1)
      : loginAlerts
        ? 1
        : 0;
  db.prepare(
    "UPDATE admin_security SET session_timeout = ?, login_alerts = ?, updated_at = ? WHERE user_id = ?",
  ).run(timeout, alerts, nowIso(), userId);
  return getSecurityStatus(userId);
}

function securityError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}
