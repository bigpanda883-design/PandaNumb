import express from "express";
import cors from "cors";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";

import {
  appendUserNumber,
  appendUserTransaction,
  assertModeMatches as assertDepositModeMatches,
  clearWebhookEvent,
  completePasswordReset,
  createUserWithSession,
  createEmailVerificationCode,
  createPasswordResetToken,
  createSession,
  creditWallet,
  DATABASE_PATH,
  debitWallet,
  getDepositByTransactionId,
  getWebhookEvent,
  getVirtualAccountForUser,
  getAdminPaymentSummary,
  getUserDetailForAdmin,
  listDepositsForAdmin,
  listDepositsForUser,
  listPurchasesForAdmin,
  listTransactionsForAdmin,
  listUsersForAdmin,
  listVirtualAccountsForAdmin,
  listWebhookEventsForAdmin,
  listUncreditedDeposits,
  claimVirtualAccountSlot,
  reclaimVirtualAccountSlot,
  saveVirtualAccountDetails,
  markVirtualAccountFailure,
  recordConfirmedDeposit,
  recordUnconfirmedDeposit,
  getVirtualAccountByNumber,
  LEDGER_REASONS,
  ledgerBalance,
  markWebhookProcessed,
  recordWebhookEvent,
  deleteAllSessionsForUser,
  deleteSessionByToken,
  getLatestPasswordResetCode,
  getLatestEmailVerificationCode,
  getPasswordResetTokenByHash,
  getSessionFromToken,
  getUserByEmail,
  getUserById,
  getUserByPhone,
  hasUserWithRole,
  hashToken,
  incrementPasswordResetAttempts,
  incrementEmailVerificationAttempts,
  invalidatePasswordResetCodesForUser,
  invalidatePasswordResetTokensForUser,
  markPasswordResetCodeVerified,
  markPasswordResetUsed,
  safeUser,
  syncAllowlistedAdminRoles,
  updatePasswordAndCreateSession,
  updateUserProfile,
  updateUserNumber,
  updateUserPassword,
  verifyUserEmail,
  PRESENCE_WINDOW_MS,
  presenceCutoffIso,
  touchPresence,
  getSessionIdFromToken,
  getLatestSessionSeen,
  listUserSessions,
  deleteSessionById,
  deleteOtherSessions,
  updateUserPreferences,
  updateUserContact,
  getPresenceSummary,
  isUserOnline,
  listPriceOverrides,
  upsertPriceOverride,
  deletePriceOverride,
  getServiceAvailability,
  setServiceAvailability,
  createAnnouncement,
  updateAnnouncement,
  getAnnouncement,
  listAnnouncements,
  getAnnouncementStats,
  deleteDraftAnnouncement,
  resolveAnnouncementRecipients,
  deliverAnnouncement,
  listNotificationsForUser,
  markNotificationRead,
  markAllNotificationsReadForUser,
  recordActivity,
  listActivityLogs,
  getActivityLogStats,
  listActivityActors,
} from "./db.js";
import {
  RESET_CODE_TTL_MINUTES,
  sendPasswordResetLinkEmail,
  isEmailConfigured,
  sendLoginNotificationEmail,
  sendEmailVerificationEmail,
  sendWelcomeEmail,
} from "./emailService.js";
import db from "./db.js";
import {
  getYankeeBalance,
  getYankeeNumbersStatus,
  requestYankeeNumber,
  getYankeeActivationStatus,
  setYankeeActivationStatus,
  getYankeeApiKey,
} from "./yankeeService.js";
import {
  resolveProviderCountry,
  resolveProviderService,
} from "./providerMapping.js";
import smsProxyRouter from "./smsProxy.js";
import smsRouter from "./smsRouter.js";
import { reloadSellingPriceOverrides } from "./priceOverrides.js";
import { getCountryEntry } from "../src/config/countryCatalog.js";
import {
  describeConfig as describeNeuraPayConfig,
  createPermanentVirtualAccount,
  NeuraPayError,
  verifyTransaction as verifyNeuraPayTransaction,
  verifyWebhookSignature,
} from "./neurapay.js";
import { DEPOSIT_LIMITS } from "./depositLimits.js";
import {
  MarketplaceError,
  addStock,
  createProduct,
  deleteProduct,
  getProductForAdmin,
  getPublicProduct,
  listAllPurchasesForAdmin,
  listCategories,
  listProductsForAdmin,
  listPublicProducts,
  listPurchasesForProduct,
  listPurchasesForUser,
  purchaseProduct,
  revealPurchaseAccess,
  updateProduct,
} from "./marketplace.js";
import { assertMarketplaceKeysConfigured } from "./marketplaceSecrets.js";
import {
  BLOCKED_SERVICES,
  getBlockedReason,
  getCardTiers,
  getPricingConfig,
  getTierConfig,
  priceVariant,
  resolveCatalogueService,
  resolveTierKey,
  PRICE_TIERS,
  SELLABLE_SERVICES,
} from "./pricing.js";

const app = express();
const PORT = Number(process.env.PORT) || 8787;
const API_KEY = getYankeeApiKey();
const PRICES_URL =
  process.env.ACC_PRICES_URL ||
  "https://www.accnumbers.com/api/v1/guest/prices";

const loginRateMap = new Map();
const registrationRateMap = new Map();
const verificationSendRateMap = new Map();
const verificationCodeRateMap = new Map();
const passwordChangeRateMap = new Map();
const resetRateMap = new Map();
// Codes are short (six digits), so guessing must be throttled separately from
// requesting them. Keyed by "verify:<ip>:<email>".
const resetCodeVerifyRateMap = new Map();
const virtualAccountRateMap = new Map();
const ADMIN_EMAILS = new Set(
  String(process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean),
);
syncAllowlistedAdminRoles([...ADMIN_EMAILS]);

// The marketplace encrypts buyers' access details. Outside development a
// missing key would mean real credentials protected by a well-known key, so a
// production process refuses to start rather than run insecurely.
try {
  assertMarketplaceKeysConfigured();
} catch (error) {
  console.error(`[marketplace] ${error?.message || error}`);
  process.exitCode = 1;
  if (String(process.env.NODE_ENV || "").toLowerCase() === "production") {
    process.exit(1);
  }
}

// Browser origins allowed to call this API with credentials. Vercel preview
// deployments are allowed by suffix so a PR preview is not blocked either.
//
// `origin: true` used to reflect ANY origin. CORS itself is not the security
// boundary here (auth is a Bearer token, not an ambient cookie), but echoing
// every origin plus `credentials: true` is what makes a mis-pointed frontend
// look like it "worked" while phone traffic went elsewhere. An explicit list
// makes a wrong API URL fail loudly and visibly instead of silently.
const ALLOWED_ORIGINS = String(
  process.env.FRONTEND_ORIGINS ||
    "https://pandanumbers.vercel.app,https://panda-numb.vercel.app,https://pandanumb.vercel.app,https://*.vercel.app,http://localhost:5173,http://localhost:4173",
)
  .split(",")
  .map((value) => value.trim().toLowerCase())
  .filter(Boolean);

function isAllowedOrigin(origin) {
  if (!origin) return true; // curl, health checks, same-origin server calls
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  const host = url.host.toLowerCase();

  // A phone testing the dev server reaches it as http://<lan-ip>:5173, which no
  // static allow-list can predict (it changes per network). Every request from
  // that phone was refused with 403 ORIGIN_NOT_ALLOWED, so login and every other
  // API failed on mobile while the laptop worked. This is only ever a plain-HTTP
  // private/LAN address - a public deployment is https and never matches - and
  // the app's auth is a Bearer token, not ambient cookies, so allowing it grants
  // a local-network device nothing a browser on the laptop does not already
  // have.
  if (url.protocol === "http:" && isPrivateHost(url.hostname)) return true;

  // Wildcard entries are matched against the HOST, so "https://*.vercel.app"
  // covers every preview URL without listing them.
  return ALLOWED_ORIGINS.some((allowed) => {
    if (allowed.startsWith("*") || allowed.includes("://*.")) {
      const suffix = allowed.slice(allowed.indexOf("*.") + 2);
      return host === suffix || host.endsWith(`.${suffix}`);
    }
    try {
      return new URL(allowed).host.toLowerCase() === host;
    } catch {
      return false;
    }
  });
}

/**
 * True for localhost and private IPv4 ranges (the LAN the dev server binds to).
 * A public hostname or public IP is never private, so production access still
 * has to be listed explicitly.
 */
function isPrivateHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return true;

  return (
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

app.use(
  cors({
    origin(origin, callback) {
      if (isAllowedOrigin(origin)) return callback(null, true);
      // No error: answer WITHOUT CORS headers, so the browser blocks it and the
      // request never reaches the handlers. The status stays a normal 403 with
      // a JSON body so a non-browser caller still gets a readable answer.
      return callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
    maxAge: 86400,
  }),
);
app.use(
  express.json({
    limit: "1mb",
    verify(req, _res, buffer) {
      req.rawBody = Buffer.from(buffer);
    },
  }),
);

// A browser request from an origin that is not allow-listed is refused HERE,
// before any route runs. It writes its JSON directly instead of calling fail():
// this middleware is registered before fail() is defined, and depending on that
// ordering silently disabled the check once (the request fell through to the
// route and the cors package still echoed the origin).
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && !isAllowedOrigin(origin)) {
    return res.status(403).json({
      error: "ORIGIN_NOT_ALLOWED",
      message: `The origin ${origin} is not allowed to call this API. Add it to FRONTEND_ORIGINS.`,
    });
  }
  return next();
});

// Health must never need a provider API key: it is the probe that tells a
// deployment whether the process is alive and reachable at all. It sits AFTER
// the origin check, so an unlisted origin is still refused here.
//
// `dbOk` / `accounts` are what tell "the backend is up" apart from "the backend
// is up but looking at a different (or freshly emptied) database" - the exact
// cause of "my account exists locally but not on the live site". Only a COUNT is
// reported: no email address, hash or token is ever returned.
app.get("/api/health", (req, res) => {
  let accounts;
  try {
    accounts = db.prepare("SELECT COUNT(*) AS c FROM users").get()?.c ?? 0;
  } catch (error) {
    console.error("[health] database check failed:", error?.message || error);
    return res.status(503).json({
      ok: false,
      dbOk: false,
      accounts: null,
      persistentStorage: Boolean(process.env.DATA_DIR),
    });
  }
  return res.json({
    ok: true,
    dbOk: true,
    accounts,
    persistentStorage: Boolean(process.env.DATA_DIR),
  });
});

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});

function rateLimitKey(ip, email = "") {
  return `${ip}:${email}`;
}

function applyRateLimit(map, key, maxRequests, windowMs) {
  const now = Date.now();
  const existing = map.get(key);

  if (!existing || now > existing.resetAt) {
    map.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }

  existing.count += 1;
  if (existing.count > maxRequests) {
    return true;
  }
  return false;
}

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ""));
}

function validatePassword(password) {
  return /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/.test(
    String(password || ""),
  );
}

function fail(res, status, code, message) {
  return res.status(status).json({ error: code, message });
}

function generateToken() {
  return crypto.randomBytes(32).toString("hex");
}

async function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";

  if (!token) {
    return fail(res, 401, "UNAUTHORIZED", "Authentication token is required.");
  }

  const session = getSessionFromToken(token);
  if (!session) {
    return fail(
      res,
      401,
      "UNAUTHORIZED",
      "Your session has expired or is invalid.",
    );
  }

  const user = getUserById(session.userId);
  if (!user) {
    return fail(res, 401, "UNAUTHORIZED", "User no longer exists.");
  }
  req.user = user;
  req.token = token;
  req.sessionId = session.id;
  // Every authenticated request is proof the account is in use right now, so it
  // also refreshes presence and the device label shown under Settings > Security.
  try {
    touchPresence(user.id, session.id, {
      userAgent: req.headers["user-agent"],
      ipAddress: req.ip,
    });
  } catch {
    // Presence is best-effort: never fail a real request because of it.
  }
  next();
}

function adminMiddleware(req, res, next) {
  const role = String(req.user?.role || "customer").toLowerCase();
  const isAuthorizedAdmin = STAFF_ROLES.includes(role);
  if (!isAuthorizedAdmin) {
    return fail(res, 403, "FORBIDDEN", "This area is not available.");
  }
  return next();
}

/** Roles allowed into the admin console. "customer" is never one of them. */
const STAFF_ROLES = [
  "super_admin",
  "admin",
  "finance_manager",
  "support_agent",
  "inventory_manager",
];

/** The caller's IP, honouring the proxy header Vercel/Render set. */
function clientIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "")
    .split(",")[0]
    .trim();
  return forwarded || String(req.ip || req.connection?.remoteAddress || "");
}

/**
 * Write one admin audit row. Never throws: an audit failure must not turn a
 * successful action into an error response for the operator.
 */
function recordAdminActivity(req, actor, details) {
  try {
    recordActivity({
      actor: {
        id: actor?.id,
        name: actor?.name || actor?.fullName || actor?.email || "",
        role: actor?.role || "",
      },
      actorType: String(actor?.role || "").toLowerCase() === "support_agent"
        ? "staff"
        : "admin",
      ipAddress: clientIp(req),
      ...details,
    });
  } catch (error) {
    console.warn(
      "[audit] could not record activity:",
      error?.message || error,
    );
  }
}


app.get("/api/health/detail", async (req, res) => {
  const pricing = getPricingConfig();

  // The provider's OWN wallet balance, read live. This is the number that
  // decides whether a purchase can succeed: the provider answers NO_BALANCE
  // when its account has no credit, and no amount of credit in a USER's wallet
  // can change that. Exposing it here means the operator can tell "out of
  // provider credit" apart from "out of stock" or "provider key wrong" without
  // reading server logs. Read-only - it never buys anything.
  let providerBalance = null;
  let providerBalanceError = null;
  if (API_KEY) {
    try {
      providerBalance = await getYankeeBalance();
    } catch (error) {
      providerBalanceError = String(
        error?.code || error?.message || "PROVIDER_ERROR",
      );
    }
  }

  res.json({
    ok: true,
    providerConfigured: Boolean(API_KEY),
    // Whole currency units (see getProviderBalance in smsProvider.js for why a
    // bare integer is treated as minor units). null = could not be read.
    providerBalance,
    providerBalanceError,
    // A purchase will be refused by the provider while this is <= 0.
    providerCanIssueNumbers:
      typeof providerBalance === "number" ? providerBalance > 0 : null,
    // Whether login/reset emails can be sent. Reports only the boolean - never
    // the host, user or password.
    emailConfigured: isEmailConfigured(),
    pricing,
  });
});

async function issueEmailVerificationCode(user) {
  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = await bcrypt.hash(code, 12);
  const expiresAt = new Date(
    Date.now() + RESET_CODE_TTL_MINUTES * 60 * 1000,
  ).toISOString();
  createEmailVerificationCode({ userId: user.id, codeHash, expiresAt });
  return sendEmailVerificationEmail(user.email, code);
}

const registerHandler = async (req, res) => {
  const name = String(req.body.name || req.body.fullName || "").trim();
  const email = String(req.body.email || "")
    .trim()
    .toLowerCase();
  const password = String(req.body.password || "");
  const phone = String(req.body.phone || "").trim();

  if (!name || !email || !phone || !password) {
    return fail(
      res,
      400,
      "INVALID_INPUT",
      "Name, email, phone number and password are required.",
    );
  }

  if (name.length < 2 || name.length > 80 || !/^[a-zA-Z\s'-]+$/.test(name)) {
    return fail(
      res,
      400,
      "INVALID_NAME",
      "Enter a valid name between 2 and 80 characters.",
    );
  }

  if (!validateEmail(email)) {
    return fail(
      res,
      400,
      "INVALID_EMAIL",
      "Please enter a valid email address.",
    );
  }

  const phoneDigits = phone.replace(/\D/g, "");
  if (
    !/^\+?[0-9\s-]+$/.test(phone) ||
    phoneDigits.length < 7 ||
    phoneDigits.length > 15
  ) {
    return fail(res, 400, "INVALID_PHONE", "Enter a valid phone number.");
  }

  if (
    applyRateLimit(
      registrationRateMap,
      rateLimitKey(req.ip, email),
      5,
      60 * 60_000,
    )
  ) {
    return fail(
      res,
      429,
      "TOO_MANY_ATTEMPTS",
      "Too many registration attempts. Please try again later.",
    );
  }

  if (!validatePassword(password)) {
    return fail(
      res,
      400,
      "WEAK_PASSWORD",
      "Password must contain uppercase, lowercase, number and special character.",
    );
  }

  if (getUserByEmail(email)) {
    return fail(
      res,
      409,
      "EMAIL_ALREADY_EXISTS",
      "This email is already registered. Please use another email or log in.",
    );
  }

  if (ADMIN_EMAILS.has(email)) {
    return fail(
      res,
      403,
      "ADMIN_ACCOUNT_REQUIRES_PROVISIONING",
      "This email cannot be registered through public signup. Please contact support.",
    );
  }

  if (phone && getUserByPhone(phone)) {
    return fail(
      res,
      409,
      "PHONE_ALREADY_EXISTS",
      "This phone number has already been used. Please use another number.",
    );
  }

  const passwordHash = await bcrypt.hash(password, 12);

  const token = generateToken();
  let user;
  try {
    user = createUserWithSession({
      name,
      email,
      passwordHash,
      phone,
      token,
    });
  } catch (error) {
    if (
      String(error?.message || "").includes("UNIQUE") ||
      String(error?.message || "").includes("unique")
    ) {
      return fail(
        res,
        409,
        "ACCOUNT_ALREADY_EXISTS",
        "This account already exists. Please use another email or log in.",
      );
    }
    throw error;
  }

  sendWelcomeEmail({ email: user.email, name: user.name }).catch((error) => {
    console.error("[auth] welcome email error:", error?.message || error);
  });

  return res.status(201).json({
    user: safeUser(user),
    token,
    message: "Your account is ready.",
  });
};

app.get("/api/auth/admin/setup-status", (_req, res) => {
  res.json({
    setupRequired: !hasUserWithRole("super_admin"),
  });
});

app.post("/api/auth/admin/register", async (req, res) => {
  if (hasUserWithRole("super_admin")) {
    return fail(
      res,
      403,
      "ADMIN_SETUP_COMPLETE",
      "Super administrator setup has already been completed.",
    );
  }

  const name = String(req.body.name || req.body.fullName || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const phone = String(req.body.phone || "").trim();
  const password = String(req.body.password || "");

  if (!name || !email || !phone || !password) {
    return fail(
      res,
      400,
      "INVALID_INPUT",
      "Name, email, phone number and password are required.",
    );
  }
  if (name.length < 2 || name.length > 80 || !/^[a-zA-Z\s'-]+$/.test(name)) {
    return fail(res, 400, "INVALID_NAME", "Enter a valid full name.");
  }
  if (!validateEmail(email)) {
    return fail(res, 400, "INVALID_EMAIL", "Enter a valid email address.");
  }
  if (!/^\+?[0-9\s-]+$/.test(phone)) {
    return fail(res, 400, "INVALID_PHONE", "Enter a valid phone number.");
  }
  if (!validatePassword(password)) {
    return fail(
      res,
      400,
      "WEAK_PASSWORD",
      "Password must contain uppercase, lowercase, number and special character.",
    );
  }
  if (getUserByEmail(email)) {
    return fail(
      res,
      409,
      "EMAIL_ALREADY_EXISTS",
      "This email is already registered. Please log in.",
    );
  }
  if (getUserByPhone(phone)) {
    return fail(
      res,
      409,
      "PHONE_ALREADY_EXISTS",
      "This phone number is already registered.",
    );
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const token = generateToken();
  let user;
  try {
    user = createUserWithSession({
      name,
      email,
      phone,
      passwordHash,
      token,
      role: "super_admin",
      permissions: { "*": true },
    });
  } catch (error) {
    if (
      String(error?.message || "").includes("UNIQUE") ||
      String(error?.message || "").includes("unique")
    ) {
      return fail(
        res,
        409,
        "ACCOUNT_ALREADY_EXISTS",
        "This account or phone number is already registered.",
      );
    }
    throw error;
  }

  sendWelcomeEmail({ email: user.email, name: user.name }).catch((error) => {
    console.error("[auth] welcome email error:", error?.message || error);
  });

  return res.status(201).json({
    user: safeUser(user),
    token,
    message: "Your Super Admin account is ready.",
  });
});

app.post("/api/auth/register", registerHandler);

// Alias: the sign-up UI posts to /api/auth/signup, but the real handler lives
// at /api/auth/register. Forward the body to that handler instead of
// re-dispatching the request through the router (which matched this same route
// again and produced an empty response -> "Unexpected end of JSON input").
app.post("/api/auth/signup", registerHandler);

app.post("/api/auth/resend-verification", async (req, res) => {
  const email = String(req.body.email || "")
    .trim()
    .toLowerCase();
  if (!validateEmail(email)) {
    return fail(
      res,
      400,
      "INVALID_EMAIL",
      "Please enter a valid email address.",
    );
  }
  if (
    applyRateLimit(
      verificationSendRateMap,
      rateLimitKey(req.ip, email),
      3,
      60_000,
    )
  ) {
    return fail(
      res,
      429,
      "TOO_MANY_ATTEMPTS",
      "Too many verification requests. Please wait a minute and try again.",
    );
  }

  const user = getUserByEmail(email);
  if (user && !user.emailVerifiedAt) {
    await issueEmailVerificationCode(user);
  }
  return res.json({
    emailConfigured: isEmailConfigured(),
    message:
      "If this email has an account that still needs verification, a new code was requested.",
  });
});

app.post("/api/auth/verify-email", async (req, res) => {
  const email = String(req.body.email || "")
    .trim()
    .toLowerCase();
  const code = String(req.body.code || "").trim();
  if (!validateEmail(email)) {
    return fail(
      res,
      400,
      "INVALID_EMAIL",
      "Please enter a valid email address.",
    );
  }
  if (!/^\d{6}$/.test(code)) {
    return fail(
      res,
      400,
      "INVALID_CODE",
      "Enter the 6-digit verification code.",
    );
  }
  if (
    applyRateLimit(
      verificationCodeRateMap,
      rateLimitKey(req.ip, email),
      10,
      60_000,
    )
  ) {
    return fail(
      res,
      429,
      "TOO_MANY_ATTEMPTS",
      "Too many code attempts. Please wait a minute and try again.",
    );
  }

  const user = getUserByEmail(email);
  const verificationCode = user
    ? getLatestEmailVerificationCode(user.id)
    : null;
  const invalidCode = () =>
    fail(
      res,
      400,
      "INVALID_CODE",
      "The verification code is incorrect or has expired.",
    );

  if (!user || !verificationCode || verificationCode.used_at) {
    return invalidCode();
  }
  if (new Date(verificationCode.expires_at).getTime() < Date.now()) {
    return fail(
      res,
      400,
      "CODE_EXPIRED",
      "This verification code has expired. Request a new one.",
    );
  }
  if (Number(verificationCode.attempts || 0) >= 5) {
    return fail(
      res,
      400,
      "CODE_LOCKED",
      "Too many failed attempts. Request a new code.",
    );
  }

  const matches = await bcrypt.compare(code, verificationCode.code_hash);
  if (!matches) {
    incrementEmailVerificationAttempts(verificationCode.id);
    return invalidCode();
  }

  const result = verifyUserEmail({
    userId: user.id,
    codeId: verificationCode.id,
  });
  if (!result) return invalidCode();

  const token = generateToken();
  createSession({ userId: user.id, token });
  if (result.verifiedNow) {
    sendWelcomeEmail({ email: user.email, name: user.name }).catch((error) => {
      console.error("[auth] welcome email error:", error?.message || error);
    });
  }

  return res.json({
    user: safeUser(getUserById(user.id)),
    token,
    message: "Your email has been verified.",
  });
});

app.post("/api/auth/login", async (req, res) => {
  const email = String(req.body.email || "")
    .trim()
    .toLowerCase();
  const password = String(req.body.password || "");
  const key = rateLimitKey(req.ip, email);

  if (applyRateLimit(loginRateMap, key, 8, 60_000)) {
    return fail(
      res,
      429,
      "TOO_MANY_ATTEMPTS",
      "Too many login attempts. Please try again later.",
    );
  }

  if (!email || !password) {
    return fail(res, 400, "INVALID_INPUT", "Email and password are required.");
  }

  if (!validateEmail(email)) {
    return fail(
      res,
      400,
      "INVALID_EMAIL",
      "Please enter a valid email address.",
    );
  }

  const user = getUserByEmail(email);
  if (!user) {
    return fail(
      res,
      401,
      "INVALID_CREDENTIALS",
      "Incorrect email or password.",
    );
  }

  const passwordMatches = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatches) {
    return fail(
      res,
      401,
      "INVALID_CREDENTIALS",
      "Incorrect email or password.",
    );
  }

  const token = generateToken();
  createSession({ userId: user.id, token });

  // Sign-ins are part of the admin audit trail. Recorded here (not in the
  // middleware) so the login itself is captured, and only for staff roles.
  if (STAFF_ROLES.includes(String(user.role || "").toLowerCase())) {
    recordAdminActivity(req, user, {
      action: "auth.login",
      actionLabel: "Administrator signed in",
      targetType: "session",
      targetLabel: user.email,
    });
  }

  // Credentials are verified and the session exists - only now is the
  // notification sent. Every failure path above returns before this line, so a
  // wrong password or unknown email can never trigger a "successful login"
  // email. Delivery is NOT awaited: a slow or unreachable mailbox must not delay
  // the sign-in, and its failure must never turn a successful login into an
  // error (see sendLoginNotificationEmail, which never throws).
  sendLoginNotificationEmail({ email: user.email, name: user.name }).catch(
    (error) => {
      console.error(
        "[auth] login notification error:",
        error?.message || error,
      );
    },
  );

  return res.json({
    user: safeUser(user),
    token,
  });
});

app.get("/api/auth/me", authMiddleware, (req, res) => {
  return res.json({ user: safeUser(req.user) });
});

app.put("/api/auth/me", authMiddleware, (req, res) => {
  const name = String(req.body.fullName || "").trim();
  const phone = String(req.body.phone || "").trim();

  if (name.length < 2 || name.length > 80) {
    return fail(
      res,
      400,
      "INVALID_NAME",
      "Full name must be between 2 and 80 characters.",
    );
  }
  if (phone && !/^\+?[0-9][0-9\s()-]{6,19}$/.test(phone)) {
    return fail(res, 400, "INVALID_PHONE", "Enter a valid phone number.");
  }

  const existingPhoneUser = getUserByPhone(phone);
  if (existingPhoneUser && existingPhoneUser.id !== req.user.id) {
    return fail(
      res,
      409,
      "PHONE_ALREADY_EXISTS",
      "That phone number is already associated with another account.",
    );
  }

  const user = updateUserProfile({ userId: req.user.id, name, phone });
  return res.json({ user: safeUser(user) });
});

app.post("/api/auth/change-password", authMiddleware, async (req, res) => {
  if (
    applyRateLimit(
      passwordChangeRateMap,
      rateLimitKey(req.ip, req.user.id),
      5,
      60 * 60 * 1000,
    )
  ) {
    return fail(
      res,
      429,
      "TOO_MANY_ATTEMPTS",
      "Too many password change attempts. Please try again later.",
    );
  }

  const currentPassword = String(req.body.currentPassword || "");
  const newPassword = String(req.body.newPassword || "");
  if (!currentPassword || !newPassword) {
    return fail(
      res,
      400,
      "INVALID_INPUT",
      "Current and new passwords are required.",
    );
  }
  if (!validatePassword(newPassword)) {
    return fail(
      res,
      400,
      "WEAK_PASSWORD",
      "Password must contain uppercase, lowercase, number and special character.",
    );
  }

  const currentMatches = await bcrypt.compare(
    currentPassword,
    req.user.passwordHash,
  );
  if (!currentMatches) {
    return fail(
      res,
      401,
      "INVALID_CURRENT_PASSWORD",
      "Your current password is incorrect.",
    );
  }
  if (currentPassword === newPassword) {
    return fail(
      res,
      400,
      "PASSWORD_UNCHANGED",
      "Choose a new password that differs from your current password.",
    );
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  const token = generateToken();
  updatePasswordAndCreateSession({
    userId: req.user.id,
    passwordHash,
    token,
  });
  return res.json({
    user: safeUser(getUserById(req.user.id)),
    token,
    message: "Password changed successfully. Other sessions were signed out.",
  });
});

app.get("/api/wallet/balance", authMiddleware, (req, res) => {
  const user = getUserById(req.user.id);
  return res.json({
    balance: Number(user?.walletBalance || 0),
    user: safeUser(user),
  });
});

/* ------------------------------------------------------------------ *
 * NeuraPay bank-transfer funding.
 *
 * A webhook is only a notification. Wallet credit requires a fresh provider
 * lookup, an exact reference/account/currency match, and an atomic ledger write.
 * ------------------------------------------------------------------ */

const DEPOSIT_PROVIDER = "neurapay";

function depositMode() {
  // Mirrors the provider's effective mode: a production service is always live,
  // so a mislabelled deposit is never written to the live database as "test".
  return describeNeuraPayConfig().mode === "test" ? "test" : "live";
}

app.get("/api/payments/config", (req, res) =>
  res.json({
    ...describeNeuraPayConfig(),
    depositLimits: {
      minimum: DEPOSIT_LIMITS.minimum,
      maximum: DEPOSIT_LIMITS.maximum,
      currency: DEPOSIT_LIMITS.currency,
    },
  }),
);

app.post("/api/wallet/deposit", authMiddleware, (_req, res) =>
  fail(
    res,
    410,
    "DEPOSIT_ENDPOINT_REMOVED",
    "Direct wallet credits are not supported. Fund your wallet by bank transfer to your NeuraPay account.",
  ),
);

function publicAccount(account) {
  if (!account) return null;
  return {
    accountNumber: account.accountNumber || null,
    bankName: account.bankName || null,
    accountName: account.accountName || null,
    narration: account.narration || null,
    currency: account.currency || "NGN",
    status: account.status,
    kind: account.kind,
    mode: account.mode,
    createdAt: account.createdAt,
  };
}

app.get("/api/wallet/virtual-account", authMiddleware, (req, res) => {
  const account = getVirtualAccountForUser(req.user.id, {
    provider: DEPOSIT_PROVIDER,
  });
  const config = describeNeuraPayConfig();
  const state = account?.accountNumber
    ? account.status === "ACTIVE"
      ? "ACTIVE"
      : account.status || "PENDING"
    : account?.pendingRef
      ? "PENDING"
      : account?.status === "FAILED"
        ? "FAILED"
        : "NOT_CREATED";
  return res.json({
    account: publicAccount(account),
    currency: "NGN",
    provider: DEPOSIT_PROVIDER,
    configured: config.configured,
    mode: config.mode,
    missing: config.missing,
    accountCreationSupported: config.configured,
    state,
  });
});

app.post("/api/wallet/virtual-account", authMiddleware, async (req, res) => {
  const providerOptions = { provider: DEPOSIT_PROVIDER };
  const existing = getVirtualAccountForUser(req.user.id, providerOptions);
  if (existing?.accountNumber) {
    return res.json({
      account: publicAccount(existing),
      created: false,
      state: existing.status || "PENDING",
    });
  }

  const config = describeNeuraPayConfig();
  if (!config.configured) {
    return fail(
      res,
      503,
      "PAYMENT_NOT_CONFIGURED",
      `Bank transfer funding is unavailable. Configure ${config.missing.join(", ")} on the server.`,
    );
  }

  if (
    applyRateLimit(
      virtualAccountRateMap,
      rateLimitKey(req.ip, req.user.id),
      3,
      60 * 60_000,
    )
  ) {
    return fail(
      res,
      429,
      "TOO_MANY_ATTEMPTS",
      "Too many account setup attempts. Please wait and try again.",
    );
  }

  let slot;
  if (existing?.pendingRef) {
    return fail(
      res,
      409,
      "ACCOUNT_CREATION_PENDING",
      "Account setup is still being confirmed. Contact support before retrying.",
    );
  }
  if (existing) {
    slot = reclaimVirtualAccountSlot(req.user.id, providerOptions);
  } else {
    slot = claimVirtualAccountSlot({
      userId: req.user.id,
      provider: DEPOSIT_PROVIDER,
      mode: config.mode,
      customerEmail: req.user.email,
      pendingRef: `PN-${crypto.randomUUID()}`,
    });
  }

  if (!slot?.claimed) {
    const account =
      slot?.account ||
      getVirtualAccountForUser(req.user.id, providerOptions);
    if (account?.accountNumber) {
      return res.json({ account: publicAccount(account), created: false });
    }
    return fail(
      res,
      409,
      "ACCOUNT_CREATION_PENDING",
      "Account setup is already in progress. Please wait before trying again.",
    );
  }

  const pendingRef =
    slot.account?.pendingRef ||
    getVirtualAccountForUser(req.user.id, providerOptions)?.pendingRef;
  try {
    const account = await createPermanentVirtualAccount({
      customerName: req.user.name,
      customerEmail: req.user.email,
      reference: pendingRef,
    });
    const saved = saveVirtualAccountDetails(req.user.id, {
      ...account,
      provider: DEPOSIT_PROVIDER,
      status: account.accountStatus,
    });
    if (!saved?.accountNumber) {
      throw new Error("VIRTUAL_ACCOUNT_SAVE_FAILED");
    }
    return res.status(201).json({
      account: publicAccount(saved),
      created: true,
      state: saved.status,
    });
  } catch (error) {
    const uncertain =
      error?.code === "PROVIDER_TIMEOUT" ||
      error?.code === "PROVIDER_UNREACHABLE" ||
      Number(error?.status || 0) >= 500;
    if (!uncertain) {
      markVirtualAccountFailure(req.user.id, providerOptions);
    }
    console.error(
      `[neurapay] virtual account creation ${req.user.id} failed: ${error?.code || "PROVIDER_ERROR"}`,
    );
    if (error instanceof NeuraPayError) {
      return fail(
        res,
        error.status || 502,
        error.code,
        uncertain
          ? "NeuraPay could not confirm whether the account was created. Contact support before retrying."
          : error.message,
      );
    }
    return fail(
      res,
      502,
      "ACCOUNT_CREATE_FAILED",
      "NeuraPay could not complete bank account setup. Please try again later.",
    );
  }
});

app.get("/api/wallet/deposits", authMiddleware, (req, res) => {
  const page = listDepositsForUser(req.user.id, {
    limit: req.query.limit,
    offset: req.query.offset,
  });
  return res.json({
    deposits: page.deposits.map((deposit) => ({
      id: deposit.id,
      reference: deposit.txRef || deposit.transactionId,
      transactionId: deposit.transactionId,
      providerReference: deposit.providerReference,
      amount: deposit.amount,
      currency: deposit.currency,
      status: deposit.status,
      credited: Boolean(deposit.creditedAt),
      creditedAt: deposit.creditedAt,
      previousBalance: deposit.previousBalance,
      newBalance: deposit.newBalance,
      narration: deposit.narration,
      createdAt: deposit.createdAt,
    })),
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    balance: Number(getUserById(req.user.id)?.walletBalance || 0),
  });
});

app.get("/api/admin/me", authMiddleware, adminMiddleware, (_req, res) =>
  res.json({ isAdmin: true }),
);


app.get(
  "/api/admin/payments/virtual-accounts",
  authMiddleware,
  adminMiddleware,
  (req, res) =>
    res.json(
      listVirtualAccountsForAdmin({
        search: String(req.query.search || "").slice(0, 100),
        limit: req.query.limit,
        offset: req.query.offset,
      }),
    ),
);

app.get(
  "/api/admin/payments/deposits",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const status = String(req.query.status || "").trim().toUpperCase();
    if (status && !["CREDITED", "PENDING", "REVIEW", "FAILED"].includes(status)) {
      return fail(res, 400, "INVALID_STATUS", "Choose a valid deposit status.");
    }
    return res.json(
      listDepositsForAdmin({
        status,
        search: String(req.query.search || "").slice(0, 100),
        limit: req.query.limit,
        offset: req.query.offset,
      }),
    );
  },
);

app.get(
  "/api/admin/payments/webhooks",
  authMiddleware,
  adminMiddleware,
  (req, res) =>
    res.json(
      listWebhookEventsForAdmin({
        limit: req.query.limit,
        offset: req.query.offset,
      }),
    ),
);

// The admin console reads these four feeds on every page. They are read-only
// operator views: no write action is exposed here yet.
app.get("/api/admin/payments/summary", authMiddleware, adminMiddleware, (_req, res) =>
  res.json({
    ...getAdminPaymentSummary(),
    provider: describeNeuraPayConfig(),
  }),
);

app.get("/api/admin/users", authMiddleware, adminMiddleware, (req, res) =>
  res.json(
    listUsersForAdmin({
      search: querySearch(req),
      presence: String(req.query.presence || ""),
      limit: req.query.limit,
      offset: req.query.offset,
    }),
  ),
);

app.get("/api/admin/users/:id", authMiddleware, adminMiddleware, (req, res) => {
  const user = getUserDetailForAdmin(String(req.params.id || "").trim());
  if (!user) return fail(res, 404, "NOT_FOUND", "That account does not exist.");
  return res.json({ user });
});

app.get("/api/admin/purchases", authMiddleware, adminMiddleware, (req, res) =>
  res.json(
    listPurchasesForAdmin({
      search: String(req.query.search || "").slice(0, 100),
      limit: req.query.limit,
      offset: req.query.offset,
    }),
  ),
);

app.get(
  "/api/admin/transactions",
  authMiddleware,
  adminMiddleware,
  (req, res) =>
    res.json(
      listTransactionsForAdmin({
        search: String(req.query.search || "").slice(0, 100),
        limit: req.query.limit,
        offset: req.query.offset,
      }),
    ),
);

app.post("/api/webhooks/neurapay", async (req, res) => {
  const config = describeNeuraPayConfig();
  if (!config.configured) {
    return fail(res, 503, "PAYMENT_NOT_CONFIGURED", "Webhook is not configured.");
  }
  if (
    !verifyWebhookSignature(
      req.rawBody,
      req.headers["x-neurapay-signature"],
    )
  ) {
    return fail(res, 401, "INVALID_SIGNATURE", "Webhook signature could not be verified.");
  }

  const payload = req.body && typeof req.body === "object" ? req.body : {};
  const data = payload.data && typeof payload.data === "object" ? payload.data : {};
  const eventType = String(
    payload.event || payload.type || payload["event.type"] || "",
  ).trim();
  const transactionReference = String(
    data.reference || payload.reference || "",
  ).trim();
  const dedupeKey =
    String(payload.id || "").trim() ||
    (eventType || transactionReference
      ? `${eventType}:${transactionReference}`
      : crypto
          .createHash("sha256")
          .update(req.rawBody || Buffer.alloc(0))
          .digest("hex"));

  const { duplicate } = recordWebhookEvent({
    provider: DEPOSIT_PROVIDER,
    eventKey: dedupeKey,
    payload: { type: eventType || null, transactionId: transactionReference || null },
  });
  if (duplicate) {
    const previous = getWebhookEvent(dedupeKey, DEPOSIT_PROVIDER);
    if (
      previous?.processed_at &&
      ["SUCCESS", "ALREADY_CREDITED"].includes(previous.outcome)
    ) {
      return res.json({ ok: true, duplicate: true });
    }
  }

  try {
    const outcome = await processTransferWebhook({
      data,
      eventType,
      transactionReference,
    });
    markWebhookProcessed(dedupeKey, outcome.state, DEPOSIT_PROVIDER);
    if (outcome.state === "ERROR") {
      clearWebhookEvent(dedupeKey, DEPOSIT_PROVIDER);
      return fail(res, 500, "WEBHOOK_PROCESSING_FAILED", "The deposit could not be processed yet.");
    }
    return res.json({ ok: true, ...outcome });
  } catch (error) {
    clearWebhookEvent(dedupeKey, DEPOSIT_PROVIDER);
    console.error(
      `[neurapay] webhook ${dedupeKey} failed: ${error?.code || "PROVIDER_ERROR"}`,
    );
    return fail(res, 500, "WEBHOOK_PROCESSING_FAILED", "The deposit could not be processed yet.");
  }
});

async function processTransferWebhook({
  data,
  eventType,
  transactionReference,
}) {
  if (!transactionReference) {
    return { state: "IGNORED", ignored: "NO_TRANSACTION_REFERENCE" };
  }
  if (/reverse|refund|chargeback/i.test(eventType)) {
    const prior = getDepositByTransactionId(transactionReference);
    return prior?.creditedAt
      ? { state: "REVERSAL_RECORDED", requiresReview: true, transactionId: transactionReference }
      : { state: "IGNORED", ignored: "UNKNOWN_DEPOSIT" };
  }

  const known = getDepositByTransactionId(transactionReference);
  if (known?.creditedAt) {
    return { state: "ALREADY_CREDITED", transactionId: transactionReference };
  }

  const verified = await verifyNeuraPayTransaction(transactionReference);
  if (verified.reference !== transactionReference) {
    return { state: "REVIEW", reason: "TRANSACTION_REFERENCE_MISMATCH" };
  }

  const eventAmount =
    data.amount === undefined ? null : Number(data.amount);
  const eventCurrency = String(data.currency || "").trim().toUpperCase();
  if (
    (eventAmount !== null && eventAmount !== verified.amount) ||
    (eventCurrency && eventCurrency !== verified.currency)
  ) {
    return { state: "REVIEW", reason: "WEBHOOK_TRANSACTION_MISMATCH" };
  }

  const account = getVirtualAccountByNumber(verified.virtualAccountNumber, {
    provider: DEPOSIT_PROVIDER,
  });
  if (!account) {
    console.warn(
      `[neurapay] deposit ${transactionReference} could not be matched to a Panda account`,
    );
    return { state: "REVIEW", reason: "UNMATCHED_ACCOUNT" };
  }

  return settleVerifiedDeposit({ account, verified, eventKey: eventType });
}

function settleVerifiedDeposit({ account, verified, eventKey = null }) {
  const mode = depositMode();
  const transactionId = verified.reference;
  const amount = verified.amount;
  const status = verified.status;
  const recordUnconfirmed = (state, reason = null) =>
    recordUnconfirmedDeposit({
      account,
      provider: DEPOSIT_PROVIDER,
      mode,
      transactionId,
      amount,
      currency: verified.currency,
      status: state,
      providerStatus: status,
      reason,
      payerName: verified.payerName,
      narration: verified.narration,
      eventKey,
    });

  if (!verified.virtualAccountNumber || verified.virtualAccountNumber !== account.accountNumber) {
    recordUnconfirmed("REVIEW", "ACCOUNT_NUMBER_MISMATCH");
    return { state: "REVIEW", reason: "ACCOUNT_NUMBER_MISMATCH" };
  }
  if (!/transfer/.test(verified.type) || /outbound|debit/.test(verified.type)) {
    recordUnconfirmed("REVIEW", "PAYMENT_TYPE_MISMATCH");
    return { state: "REVIEW", reason: "PAYMENT_TYPE_MISMATCH" };
  }
  if (account.status !== "ACTIVE") {
    recordUnconfirmed("REVIEW", "ACCOUNT_NOT_ACTIVE");
    return { state: "REVIEW", reason: "ACCOUNT_NOT_ACTIVE" };
  }
  if (!assertDepositModeMatches(account, mode)) {
    recordUnconfirmed("REVIEW", "MODE_MISMATCH");
    return { state: "REVIEW", reason: "MODE_MISMATCH" };
  }

  if (!["success", "successful"].includes(status)) {
    const failed = /fail|cancel|declin|reverse|error/.test(status);
    const state = failed ? "FAILED" : "PENDING";
    recordUnconfirmed(state);
    return { state, transactionId };
  }
  if (verified.currency !== account.currency.toUpperCase()) {
    recordUnconfirmed("REVIEW", "CURRENCY_MISMATCH");
    return { state: "REVIEW", reason: "CURRENCY_MISMATCH" };
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return { state: "REVIEW", reason: "AMOUNT_INVALID" };
  }

  const result = recordConfirmedDeposit({
    account,
    provider: DEPOSIT_PROVIDER,
    mode,
    transactionId,
    amount,
    currency: verified.currency,
    providerStatus: status,
    txRef: transactionId,
    providerReference: verified.providerReference || null,
    payerName: verified.payerName,
    narration: verified.narration,
    eventKey,
  });
  if (!result.ok) return { state: "REVIEW", reason: result.reason };

  if (!result.alreadyApplied && result.balance !== null) {
    appendUserTransaction(account.userId, {
      id: `deposit-${DEPOSIT_PROVIDER}-${transactionId}`,
      type: "deposit",
      title: "Bank transfer deposit",
      amount: result.deposit.amount,
      status: "SUCCESSFUL",
      path: "/deposit",
      reference: `${DEPOSIT_PROVIDER}:${transactionId}`,
      date: formatTransactionDate(new Date()),
      createdAt: Date.now(),
    });
  }

  return {
    state: "SUCCESS",
    transactionId,
    amount: result.deposit.amount,
    alreadyApplied: result.alreadyApplied,
  };
}

app.post(
  "/api/health/neurapay/reconcile",
  authMiddleware,
  adminMiddleware,
  async (req, res) => {
    const expected = String(process.env.ADMIN_RECONCILE_TOKEN || "").trim();
    const provided = String(req.headers["x-reconcile-token"] || "").trim();
    if (!expected || provided !== expected) {
      return fail(res, 403, "FORBIDDEN", "This endpoint is not available.");
    }

    const pending = listUncreditedDeposits({ limit: 50 });
    const outcomes = [];
    for (const deposit of pending) {
      try {
        const account = getVirtualAccountForUser(deposit.userId, {
          provider: DEPOSIT_PROVIDER,
        });
        if (!account) {
          outcomes.push({ deposit: deposit.transactionId, state: "NO_ACCOUNT" });
          continue;
        }
        const verified = await verifyNeuraPayTransaction(deposit.transactionId);
        outcomes.push({
          deposit: deposit.transactionId,
          ...settleVerifiedDeposit({ account, verified }),
        });
      } catch (error) {
        outcomes.push({
          deposit: deposit.transactionId,
          state: "ERROR",
          code: error?.code || "PROVIDER_ERROR",
        });
      }
    }
    return res.json({ checked: pending.length, outcomes });
  },
);

/**
 * Reconciliation: does every stored balance still equal its own ledger?
 * Read-only and operator-facing; it never changes money.
 */
app.get("/api/health/ledger", authMiddleware, adminMiddleware, (req, res) => {
  const rows = db
    .prepare("SELECT id, wallet_balance FROM users")
    .all();

  const mismatches = [];
  for (const row of rows) {
    const computed = ledgerBalance(row.id);
    if (Math.abs(computed.balance - Number(row.wallet_balance)) > 0.01) {
      // Accounts that predate the ledger have history stored only in the old
      // JSON column. They are reported, never "corrected" silently.
      mismatches.push({
        userId: row.id,
        storedBalance: Number(row.wallet_balance),
        ledgerBalance: computed.balance,
      });
    }
  }

  return res.json({
    checked: rows.length,
    mismatches: mismatches.length,
    // No balances, emails or hashes are exposed - only counts and ids.
    details: req.query.verbose === "1" ? mismatches.slice(0, 50) : undefined,
  });
});

app.post("/api/auth/logout", authMiddleware, (req, res) => {
  // A staff sign-out is an auditable event; the actor is still authenticated
  // at this point, so the log write can name them.
  if (STAFF_ROLES.includes(String(req.user?.role || "").toLowerCase())) {
    recordAdminActivity(req, req.user, {
      action: "auth.logout",
      actionLabel: "Administrator signed out",
      targetType: "session",
      targetLabel: req.user.email,
    });
  }
  deleteSessionByToken(req.token);
  return res.json({ ok: true, message: "Logged out successfully." });
});

/* ------------------------------------------------------------------ *
 * Admin console: presence, inventory, selling prices, announcements,
 * notifications, audit trail and settings.
 *
 * Every value returned here is read from the live database or the upstream
 * provider. Nothing is fabricated and no secret (provider key, payment
 * credentials, password hash) is ever included in a response.
 * ------------------------------------------------------------------ */

function pagination(req, defaultLimit = 50) {
  return {
    limit: Math.min(Math.max(Number(req.query.limit) || defaultLimit, 1), 200),
    offset: Math.max(Number(req.query.offset) || 0, 0),
  };
}

function querySearch(req) {
  return String(req.query.search || "").slice(0, 100);
}

/** Presence heartbeat from the browser. Keeps the session "online". */
app.post("/api/presence/heartbeat", authMiddleware, (req, res) => {
  touchPresence(req.user.id, req.sessionId, {
    confirmed: true,
    userAgent: req.headers["user-agent"] || "",
    ipAddress: clientIp(req),
  });
  return res.json({
    ok: true,
    online: true,
    windowSeconds: Math.round(PRESENCE_WINDOW_MS / 1000),
    lastSeenAt: new Date().toISOString(),
  });
});

/* ---- Users: online / offline -------------------------------------------- */

app.get("/api/admin/presence", authMiddleware, adminMiddleware, (_req, res) =>
  res.json(getPresenceSummary()),
);

app.get("/api/admin/staff", authMiddleware, adminMiddleware, (req, res) => {
  const page = pagination(req);
  const search = querySearch(req);
  // "/api/admin/staff" must be registered before "/api/admin/users/:id" is used
  // with an id of "staff"; it is, because it is a distinct path.
  const all = listUsersForAdmin({ search, limit: 200, offset: 0 });
  const staff = all.items.filter(
    (user) => String(user.role || "customer") !== "customer",
  );
  return res.json({
    items: staff.slice(page.offset, page.offset + page.limit),
    total: staff.length,
    ...page,
  });
});

/**
 * One customer's sessions and the activities recorded against them. Used by
 * the Security screen; never returns a token or a password hash.
 */
app.get(
  "/api/admin/users/:id/sessions",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const userId = String(req.params.id || "").trim();
    const user = getUserById(userId);
    if (!user) return fail(res, 404, "NOT_FOUND", "That account does not exist.");
    return res.json({
      online: isUserOnline(userId),
      lastSeenAt: getLatestSessionSeen(userId),
      sessions: listUserSessions(userId).map((session) => ({
        ...session,
        current: session.id === req.sessionId,
      })),
    });
  },
);

app.delete(
  "/api/admin/users/:id/sessions/:sessionId",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const userId = String(req.params.id || "").trim();
    const removed = deleteSessionById(userId, req.params.sessionId);
    if (!removed) {
      return fail(res, 404, "NOT_FOUND", "That session is no longer active.");
    }
    recordAdminActivity(req, req.user, {
      action: "security.session_revoked",
      actionLabel: "Session terminated",
      targetType: "user",
      targetId: userId,
      targetLabel: getUserById(userId)?.email || userId,
      detail: `Session ${req.params.sessionId} was ended by an administrator.`,
    });
    return res.json({ ok: true });
  },
);

/* ---- Inventory: provider data, availability and selling prices ---------- */

/**
 * Flatten the provider catalogue into one row per country/card/variant.
 * The cost comes from the upstream payload; the price is whatever pricing.js
 * (with any operator override) says Panda Number charges. A row is never
 * invented: a variant the provider does not list does not appear.
 */
function buildInventoryRows({ search = "", country = "", card = "", pageLimit = 100, pageOffset = 0 }) {
  const payload = pricesCache.payload;
  if (!payload) {
    return {
      ready: false,
      items: [],
      total: 0,
      stats: null,
      rows: [],
    };
  }

  const pricing = getPricingConfig();
  const overrides = listPriceOverrides();
  const overrideMap = new Map(
    overrides.map((entry) => [
      `${entry.countrySlug}|${entry.cardId}|${entry.variantId}`,
      entry,
    ]),
  );
  const availability = getServiceAvailability();
  const rows = [];

  for (const [countrySlug, services] of Object.entries(payload)) {
    if (!services || typeof services !== "object") continue;
    for (const [cardId, entry] of Object.entries(SELLABLE_SERVICES)) {
      const catalogueService = entry.catalogueService || cardId;
      const variants = services[catalogueService];
      if (!variants || typeof variants !== "object") continue;
      for (const [variantId, info] of Object.entries(variants)) {
        if (!info || typeof info !== "object") continue;
        const cost = Number(info.cost);
        const count = Number(info.count);
        if (!Number.isFinite(cost) || cost <= 0) continue;
        if (!Number.isFinite(count) || count < 0) continue;

        const quote = priceVariant(
          { cost, serviceId: cardId, variantId, countrySlug },
          pricing,
        );
        if (!quote) continue;

        const override = overrideMap.get(`${countrySlug}|${cardId}|${variantId}`);
        const sellable = quote.status !== "below-min-profit";
        rows.push({
          id: `${countrySlug}:${cardId}:${variantId}`,
          countrySlug,
          countryName: countryLabels[countrySlug] || countrySlug,
          countryFlag: countryFlags[countrySlug] || null,
          cardId,
          service: entry.displayName || cardId,
          providerService: entry.provider || cardId,
          providerServiceId: catalogueService,
          variantId,
          stock: count,
          providerCost: cost,
          sellingPrice: sellable ? quote.price : null,
          autoPrice: quote.price,
          profit: sellable ? quote.profit : null,
          priceSource: quote.priceSource,
          priceNote: quote.note,
          sellable: sellable && availability.get(cardId) !== false,
          serviceEnabled: availability.get(cardId) !== false,
          serviceBlocked: quote.status === "below-min-profit",
          customPrice: Boolean(override),
          updatedAt: override?.updatedAt || null,
          updatedBy: override?.updatedBy || null,
        });
      }
    }
  }

  const needle = search.trim().toLowerCase();
  const filtered = rows.filter((row) => {
    if (country && row.countrySlug !== country) return false;
    if (card && row.cardId !== card) return false;
    if (!needle) return true;
    return (
      row.countryName.toLowerCase().includes(needle) ||
      row.service.toLowerCase().includes(needle) ||
      row.variantId.toLowerCase().includes(needle) ||
      row.providerServiceId.toLowerCase().includes(needle)
    );
  });

  const countries = new Set(rows.map((row) => row.countrySlug));
  const stats = {
    countries: countries.size,
    services: new Set(rows.map((row) => row.cardId)).size,
    totalStock: rows.reduce((sum, row) => sum + row.stock, 0),
    activeServices: rows.filter((row) => row.sellable).length,
    lowStock: rows.filter((row) => row.sellable && row.stock > 0 && row.stock <= 5)
      .length,
    outOfStock: rows.filter((row) => row.stock <= 0).length,
    customPrices: rows.filter((row) => row.customPrice).length,
    totalVariants: rows.length,
  };

  return {
    ready: true,
    items: filtered.slice(pageOffset, pageOffset + pageLimit),
    total: filtered.length,
    stats,
    rows,
  };
}

/** Country labels for inventory rows (the payload only carries slugs). */
let countryLabels = Object.create(null);
let countryFlags = Object.create(null);
function refreshCountryLabels() {
  const built = buildCountryLabels(Object.keys(pricesCache.payload || {}));
  countryLabels = built.labels;
  countryFlags = built.flags;
}

/** "united_states" -> "United States", using the app's own catalogue names. */
function buildCountryLabels(slugs) {
  const labels = Object.create(null);
  const flags = Object.create(null);
  for (const slug of slugs) {
    const entry = getCountryEntry(slug);
    labels[slug] =
      entry?.name ||
      slug
        .split(/[_-]/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");
    flags[slug] = entry?.flagUrl || null;
  }
  return { labels, flags };
}

function providerStatus() {
  const ready = pricesCache.payload !== null;
  return {
    name: "ACC Numbers catalogue",
    configured: Boolean(API_KEY),
    connected: ready && !pricesCache.lastError,
    ready,
    loading: pricesCache.inflight !== null,
    lastFetchedAt: ready ? new Date(pricesCache.fetchedAt).toISOString() : null,
    lastError: pricesCache.lastError || null,
    stale:
      ready && Date.now() - pricesCache.fetchedAt >= PRICES_CACHE_TTL_MS,
  };
}

app.get("/api/admin/inventory", authMiddleware, adminMiddleware, (req, res) => {
  const { limit, offset } = pagination(req, 100);
  if (pricesCache.payload && Object.keys(countryLabels).length === 0) {
    refreshCountryLabels();
  }
  const result = buildInventoryRows({
    search: querySearch(req),
    country: String(req.query.country || ""),
    card: String(req.query.card || ""),
    pageLimit: limit,
    pageOffset: offset,
  });
  const { rows, ...rest } = result;
  if (!result.ready) {
    return fail(
      res,
      503,
      "CATALOGUE_NOT_READY",
      "The provider inventory is still loading. Try again in a moment.",
    );
  }
  return res.json({
    ...rest,
    limit,
    offset,
    provider: providerStatus(),
    countries: [...new Set(rows.map((row) => row.countrySlug))]
      .sort()
      .map((slug) => ({ id: slug, label: countryLabels[slug] || slug })),
    services: [...new Set(rows.map((row) => row.cardId))].sort().map((id) => ({
      id,
      label: SELLABLE_SERVICES[id]?.displayName || id,
    })),
  });
});

app.get("/api/admin/inventory/status", authMiddleware, adminMiddleware, (_req, res) =>
  res.json(providerStatus()),
);

app.post(
  "/api/admin/inventory/refresh",
  authMiddleware,
  adminMiddleware,
  async (req, res) => {
    try {
      await loadPrices();
      refreshCountryLabels();
      recordAdminActivity(req, req.user, {
        action: "inventory.refreshed",
        actionLabel: "Inventory refreshed from provider",
        targetType: "inventory",
        targetLabel: "Provider catalogue",
      });
      return res.json({ ok: true, provider: providerStatus() });
    } catch (error) {
      return fail(
        res,
        502,
        "PROVIDER_UNAVAILABLE",
        `Could not refresh the provider inventory: ${
          error?.code || error?.message || "unknown error"
        }`,
      );
    }
  },
);

/**
 * Set the customer-facing SELLING price for one offer. The provider cost is
 * read from the catalogue and never written. The price is refused when it
 * would sell below the provider cost (that is a loss, not a discount).
 */
app.put(
  "/api/admin/inventory/price",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const countrySlug = String(req.body.countrySlug || "").trim();
    const cardId = String(req.body.cardId || "").trim();
    const variantId = String(req.body.variantId || "").trim();
    const price = Number(req.body.price);

    if (!countrySlug || !cardId || !variantId) {
      return fail(
        res,
        400,
        "INVALID_INPUT",
        "Country, service and variant are required to set a price.",
      );
    }
    if (!Number.isFinite(price) || price <= 0) {
      return fail(res, 400, "INVALID_PRICE", "Enter a price greater than zero.");
    }
    if (price > 10_000_000) {
      return fail(
        res,
        400,
        "PRICE_TOO_HIGH",
        "That price is above the maximum allowed selling price.",
      );
    }

    const entry = SELLABLE_SERVICES[cardId];
    if (!entry) {
      return fail(res, 404, "UNKNOWN_SERVICE", "That service is not sold here.");
    }
    const catalogueService = entry.catalogueService || cardId;
    const variant =
      pricesCache.payload?.[countrySlug]?.[catalogueService]?.[variantId];
    if (!variant) {
      return fail(
        res,
        404,
        "UNKNOWN_OFFER",
        "That offer is not in the provider catalogue.",
      );
    }

    const cost = Number(variant.cost);
    if (Number.isFinite(cost) && cost > 0 && price < cost) {
      // Not refused: the operator owns the price. But it is recorded plainly,
      // and the offer is shown as unavailable rather than silently sold at a
      // loss (priceVariant reports "below-min-profit").
      console.warn(
        `[inventory] ${req.user.email} set ${countrySlug}/${cardId}/${variantId} to ₦${price} below provider cost ₦${cost}`,
      );
    }

    const rounded = Math.round(price * 100) / 100;
    const profit = Math.round((rounded - cost) * 100) / 100;
    upsertPriceOverride({
      countrySlug,
      cardId,
      variantId,
      price: rounded,
      profit,
      updatedBy: req.user.email || req.user.name || req.user.id,
    });
    reloadSellingPriceOverrides();

    recordAdminActivity(req, req.user, {
      action: "price.updated",
      actionLabel: "Selling price updated",
      targetType: "offer",
      targetId: `${countrySlug}:${cardId}:${variantId}`,
      targetLabel: `${countryLabels[countrySlug] || countrySlug} · ${entry.displayName} · ${variantId}`,
      detail: `Selling price set to ₦${rounded.toLocaleString()} (provider cost ₦${cost.toLocaleString()}, profit ₦${profit.toLocaleString()}).`,
      status:
        Number.isFinite(cost) && rounded < cost ? "warning" : "success",
    });

    return res.json({
      ok: true,
      offer: {
        countrySlug,
        cardId,
        variantId,
        sellingPrice: rounded,
        providerCost: cost,
        profit,
      },
      message: "Selling price saved. The Buy page will charge the new price.",
    });
  },
);

/** Bulk set a price for every in-stock offer of one service in one country. */
app.put(
  "/api/admin/inventory/prices/bulk",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const countrySlug = String(req.body.countrySlug || "").trim();
    const cardId = String(req.body.cardId || "").trim();
    const price = Number(req.body.price);
    if (!countrySlug || !cardId) {
      return fail(res, 400, "INVALID_INPUT", "Choose a country and a service.");
    }
    if (!Number.isFinite(price) || price <= 0) {
      return fail(res, 400, "INVALID_PRICE", "Enter a price greater than zero.");
    }

    const { rows } = buildInventoryRows({ country: countrySlug, card: cardId });
    let saved = 0;
    let skipped = 0;
    for (const row of rows) {
      if (row.stock <= 0) {
        skipped += 1;
        continue;
      }
      if (price < row.providerCost) {
        skipped += 1;
        continue;
      }
      upsertPriceOverride({
        countrySlug,
        cardId,
        variantId: row.variantId,
        price: Math.round(price * 100) / 100,
        profit: Math.round((price - row.providerCost) * 100) / 100,
        updatedBy: req.user.email || req.user.id,
      });
      saved += 1;
    }
    reloadSellingPriceOverrides();
    recordAdminActivity(req, req.user, {
      action: "price.bulk_updated",
      actionLabel: "Bulk selling price update",
      targetType: "service",
      targetId: `${countrySlug}:${cardId}`,
      targetLabel: `${countryLabels[countrySlug] || countrySlug} · ${SELLABLE_SERVICES[cardId]?.displayName || cardId}`,
      detail: `${saved} offer(s) set to ₦${price.toLocaleString()}; ${skipped} skipped (out of stock or below provider cost).`,
    });
    return res.json({ ok: true, saved, skipped });
  },
);

/** Remove an operator price so the automatic pricing rule applies again. */
app.delete(
  "/api/admin/inventory/price",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const countrySlug = String(req.query.countrySlug || "").trim();
    const cardId = String(req.query.cardId || "").trim();
    const variantId = String(req.query.variantId || "").trim();
    const removed = deletePriceOverride(countrySlug, cardId, variantId);
    if (!removed) {
      return fail(
        res,
        404,
        "NO_OVERRIDE",
        "This offer already uses the automatic price.",
      );
    }
    reloadSellingPriceOverrides();
    recordAdminActivity(req, req.user, {
      action: "price.override_removed",
      actionLabel: "Custom price removed",
      targetType: "offer",
      targetId: `${countrySlug}:${cardId}:${variantId}`,
      targetLabel: `${countryLabels[countrySlug] || countrySlug} · ${SELLABLE_SERVICES[cardId]?.displayName || cardId}`,
      detail: "The automatic pricing rule applies again.",
    });
    return res.json({ ok: true });
  },
);

/** Enable or disable a whole service for customers. */
app.put(
  "/api/admin/inventory/service",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const cardId = String(req.body.cardId || "").trim();
    if (!SELLABLE_SERVICES[cardId]) {
      return fail(res, 404, "UNKNOWN_SERVICE", "That service is not sold here.");
    }
    const sellable = Boolean(req.body.sellable);
    setServiceAvailability(cardId, sellable, req.user.email || req.user.id);
    recordAdminActivity(req, req.user, {
      action: sellable ? "inventory.service_enabled" : "inventory.service_disabled",
      actionLabel: sellable ? "Service enabled" : "Service disabled",
      targetType: "service",
      targetId: cardId,
      targetLabel: SELLABLE_SERVICES[cardId].displayName || cardId,
      detail: sellable
        ? "Customers can buy this service again."
        : "Customers can no longer buy this service.",
    });
    return res.json({ ok: true, cardId, sellable });
  },
);

/* ---- Announcements ------------------------------------------------------- */

app.get(
  "/api/admin/announcements",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const { limit, offset } = pagination(req);
    const status = String(req.query.status || "").trim().toLowerCase();
    const allowed = ["", "sent", "draft", "scheduled"];
    if (!allowed.includes(status)) {
      return fail(res, 400, "INVALID_STATUS", "Choose a valid announcement status.");
    }
    return res.json({
      ...listAnnouncements({ status, limit, offset }),
      stats: getAnnouncementStats(),
    });
  },
);

app.get(
  "/api/admin/announcements/audience",
  authMiddleware,
  adminMiddleware,
  (_req, res) => {
    const presence = getPresenceSummary();
    const all = resolveAnnouncementRecipients({ audience: "all" });
    return res.json({
      all: { count: all.length, label: "All registered customers" },
      active: {
        count: resolveAnnouncementRecipients({
          audience: "active",
          activeSince: presenceCutoffIso(24 * 60 * 60 * 1000),
        }).length,
        label: "Customers active in the last 24 hours",
      },
      online: {
        count: presence.online,
        label: `Online right now (${presence.windowSeconds}s heartbeat)`,
      },
      selected: { count: 0, label: "Selected customers" },
    });
  },
);

app.post(
  "/api/admin/announcements",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const title = String(req.body.title || "").trim();
    const body = String(req.body.body || "").trim();
    const audience = ["all", "active", "selected"].includes(req.body.audience)
      ? req.body.audience
      : "all";
    const selectedUserIds = Array.isArray(req.body.selectedUserIds)
      ? req.body.selectedUserIds.map(String).slice(0, 20000)
      : [];
    const send = Boolean(req.body.send);

    if (!title) return fail(res, 400, "TITLE_REQUIRED", "Give the announcement a title.");
    if (title.length > 140) {
      return fail(res, 400, "TITLE_TOO_LONG", "Keep the title under 140 characters.");
    }
    if (send && !body) {
      return fail(res, 400, "BODY_REQUIRED", "Write the message before sending it.");
    }
    if (body.length > 4000) {
      return fail(res, 400, "BODY_TOO_LONG", "Keep the message under 4000 characters.");
    }
    if (send && audience === "selected" && selectedUserIds.length === 0) {
      return fail(
        res,
        400,
        "NO_RECIPIENTS",
        "Select at least one customer, or send to all customers.",
      );
    }

    const announcement = createAnnouncement({
      title,
      body,
      audience,
      selectedUserIds,
      status: send ? "sending" : "draft",
      createdBy: req.user.id,
      createdByEmail: req.user.email || "",
    });

    if (!send) {
      recordAdminActivity(req, req.user, {
        action: "announcement.draft_saved",
        actionLabel: "Announcement saved as draft",
        targetType: "announcement",
        targetId: announcement.id,
        targetLabel: title,
      });
      return res.status(201).json({ announcement });
    }

    const recipients = resolveAnnouncementRecipients({
      audience,
      selectedUserIds,
      activeSince: presenceCutoffIso(24 * 60 * 60 * 1000),
    });

    if (recipients.length === 0) {
      updateAnnouncement(announcement.id, { status: "draft" });
      return fail(
        res,
        409,
        "NO_RECIPIENTS",
        "There are no customers matching that audience, so nothing was sent.",
      );
    }

    let delivery;
    try {
      delivery = deliverAnnouncement({
        announcementId: announcement.id,
        userIds: recipients,
        title,
        body,
      });
    } catch (error) {
      updateAnnouncement(announcement.id, { status: "failed" });
      recordAdminActivity(req, req.user, {
        action: "announcement.failed",
        actionLabel: "Announcement delivery failed",
        targetType: "announcement",
        targetId: announcement.id,
        targetLabel: title,
        detail: String(error?.message || error),
        status: "failed",
      });
      return fail(
        res,
        500,
        "DELIVERY_FAILED",
        "The notifications could not be created. Nothing was sent - please try again.",
      );
    }

    recordAdminActivity(req, req.user, {
      action: "announcement.sent",
      actionLabel: "Announcement sent",
      targetType: "announcement",
      targetId: announcement.id,
      targetLabel: title,
      detail: `${delivery.created} notification(s) created for ${delivery.recipientCount} recipient(s), ${delivery.failed} failed.`,
    });

    // Honest wording: a row in `notifications` means CREATED and waiting in the
    // customer's Notifications page. It is not a read receipt.
    return res.status(201).json({
      announcement: getAnnouncement(announcement.id),
      delivery: {
        ...delivery,
        createdLabel:
          "Notifications created - they now appear in each customer's Notifications page.",
      },
    });
  },
);

app.put(
  "/api/admin/announcements/:id",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const current = getAnnouncement(req.params.id);
    if (!current) return fail(res, 404, "NOT_FOUND", "That announcement does not exist.");
    if (current.status === "sent") {
      return fail(
        res,
        409,
        "ALREADY_SENT",
        "A sent announcement cannot be edited. Send a new one instead.",
      );
    }
    const title = req.body.title !== undefined ? String(req.body.title).trim() : undefined;
    const body = req.body.body !== undefined ? String(req.body.body).trim() : undefined;
    if (title !== undefined && !title) {
      return fail(res, 400, "TITLE_REQUIRED", "Give the announcement a title.");
    }
    const updated = updateAnnouncement(req.params.id, {
      title,
      body,
      audience: req.body.audience,
      selectedUserIds: req.body.selectedUserIds,
    });
    recordAdminActivity(req, req.user, {
      action: "announcement.draft_updated",
      actionLabel: "Announcement draft updated",
      targetType: "announcement",
      targetId: updated.id,
      targetLabel: updated.title,
    });
    return res.json({ announcement: updated });
  },
);

app.delete(
  "/api/admin/announcements/:id",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const current = getAnnouncement(req.params.id);
    if (!current) return fail(res, 404, "NOT_FOUND", "That announcement does not exist.");
    if (current.status !== "draft") {
      return fail(
        res,
        409,
        "NOT_A_DRAFT",
        "Only drafts can be deleted. A sent announcement is part of the record.",
      );
    }
    deleteDraftAnnouncement(current.id);
    recordAdminActivity(req, req.user, {
      action: "announcement.draft_deleted",
      actionLabel: "Announcement draft deleted",
      targetType: "announcement",
      targetId: current.id,
      targetLabel: current.title,
    });
    return res.json({ ok: true });
  },
);

/* ---- Customer notifications (the recipient's side of an announcement) ---- */

app.get("/api/notifications", authMiddleware, (req, res) => {
  const items = listNotificationsForUser(req.user.id, {
    limit: req.query.limit,
  });
  return res.json({
    items,
    unreadCount: items.filter((item) => !item.read).length,
  });
});

app.post("/api/notifications/:id/read", authMiddleware, (req, res) => {
  markNotificationRead(req.user.id, req.params.id);
  const items = listNotificationsForUser(req.user.id, { limit: 100 });
  return res.json({
    ok: true,
    unreadCount: items.filter((item) => !item.read).length,
  });
});

app.post("/api/notifications/read-all", authMiddleware, (req, res) =>
  res.json({ ok: true, updated: markAllNotificationsReadForUser(req.user.id) }),
);

/* ---- Activity log -------------------------------------------------------- */

app.get("/api/admin/activity-logs", authMiddleware, adminMiddleware, (req, res) => {
  const { limit, offset } = pagination(req);
  const result = listActivityLogs({
    search: querySearch(req),
    actorId: String(req.query.actorId || ""),
    action: String(req.query.action || ""),
    status: String(req.query.status || ""),
    from: String(req.query.from || ""),
    to: String(req.query.to || ""),
    limit,
    offset,
  });
  return res.json({
    ...result,
    stats: getActivityLogStats(),
    actors: listActivityActors(),
  });
});

/* ---- Active Logs marketplace --------------------------------------------
 *
 * Digital products (WhatsApp accounts, Telegram accounts, ...) with REAL
 * inventory. The admin defines what is sold; a purchase reserves one encrypted
 * unit, debits the wallet atomically and records the order in one transaction.
 * Access details are only ever returned to the buyer who owns them.
 */

/** Map a MarketplaceError (a business outcome) to the API's error shape. */
function failMarketplace(res, error) {
  if (error instanceof MarketplaceError) {
    return fail(res, error.status, error.code, error.message);
  }
  console.error("[marketplace]", error?.message || error);
  return fail(
    res,
    500,
    "MARKETPLACE_ERROR",
    "The marketplace could not complete this request.",
  );
}

function readProductBody(req) {
  const body = req.body || {};
  return {
    name: body.name,
    category: body.category,
    imageUrl: body.imageUrl,
    description: body.description,
    price: body.price,
    status: body.status,
    accessDetails: body.accessDetails,
    stock: body.stock,
  };
}

app.get("/api/marketplace/categories", (_req, res) => {
  return res.json({ categories: listCategories() });
});

/** Public catalogue. No price hint from the browser: prices come from here. */
app.get("/api/marketplace/products", (req, res) => {
  return res.json(
    listPublicProducts({
      search: querySearch(req),
      category: String(req.query.category || ""),
      availability: String(req.query.availability || ""),
    }),
  );
});

app.get("/api/marketplace/products/:id", (req, res) => {
  const result = getPublicProduct(String(req.params.id));
  if (!result) {
    return fail(res, 404, "NOT_FOUND", "That product is not available.");
  }
  return res.json(result);
});

/** Buy one unit with the wallet. The price is never taken from the request. */
app.post("/api/marketplace/purchase", authMiddleware, (req, res) => {
  const productId = String(req.body?.productId || "").trim();
  if (!productId) {
    return fail(res, 400, "INVALID_INPUT", "Choose a product to purchase.");
  }
  // One key per purchase attempt, from the browser. A double submit or a retry
  // replays into the SAME purchase instead of charging a second time.
  const headerKey = String(req.headers["idempotency-key"] || "").trim();
  const bodyKey = String(req.body?.idempotencyKey || "").trim();
  const idempotencyKey =
    headerKey || bodyKey || crypto.randomUUID();

  try {
    const result = purchaseProduct({
      userId: req.user.id,
      productId,
      idempotencyKey,
    });
    return res.status(result.replayed ? 200 : 201).json({
      purchase: result.purchase,
      balance: getUserById(req.user.id)?.walletBalance ?? undefined,
      replayed: result.replayed,
    });
  } catch (error) {
    return failMarketplace(res, error);
  }
});

/** A buyer's own purchases. Never includes access details. */
app.get("/api/marketplace/my-purchases", authMiddleware, (req, res) => {
  const { limit, offset } = pagination(req, 100);
  return res.json(listPurchasesForUser(req.user.id, { limit, offset }));
});

/** Access details for ONE owned purchase, decrypted server-side, on demand. */
app.get(
  "/api/marketplace/my-purchases/:id/access",
  authMiddleware,
  (req, res) => {
    try {
      return res.json(
        revealPurchaseAccess({
          userId: req.user.id,
          purchaseId: String(req.params.id),
        }),
      );
    } catch (error) {
      return failMarketplace(res, error);
    }
  },
);

/* ---- Admin: Active Logs management --------------------------------------- */

app.get(
  "/api/admin/marketplace/products",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const { limit, offset } = pagination(req);
    return res.json(
      listProductsForAdmin({
        search: querySearch(req),
        category: String(req.query.category || ""),
        status: String(req.query.status || ""),
        limit,
        offset,
      }),
    );
  },
);

app.get(
  "/api/admin/marketplace/products/:id",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const product = getProductForAdmin(String(req.params.id));
    if (!product) {
      return fail(res, 404, "NOT_FOUND", "That product no longer exists.");
    }
    return res.json({ product });
  },
);

app.post(
  "/api/admin/marketplace/products",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    try {
      const product = createProduct({
        actorId: req.user.id,
        input: readProductBody(req),
      });
      recordAdminActivity(req, req.user, {
        action: "marketplace.product.create",
        actionLabel: "Created marketplace product",
        targetType: "marketplace_product",
        targetId: product.id,
        targetLabel: product.name,
        detail: `${product.stock} unit(s) · ₦${product.price}`,
      });
      return res.status(201).json({ product });
    } catch (error) {
      return failMarketplace(res, error);
    }
  },
);

app.put(
  "/api/admin/marketplace/products/:id",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    try {
      const product = updateProduct({
        id: String(req.params.id),
        actorId: req.user.id,
        input: readProductBody(req),
      });
      recordAdminActivity(req, req.user, {
        action: "marketplace.product.update",
        actionLabel: "Updated marketplace product",
        targetType: "marketplace_product",
        targetId: product.id,
        targetLabel: product.name,
      });
      return res.json({ product });
    } catch (error) {
      return failMarketplace(res, error);
    }
  },
);

app.post(
  "/api/admin/marketplace/products/:id/stock",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    try {
      const product = addStock({
        id: String(req.params.id),
        accessDetails: String(req.body?.accessDetails || ""),
      });
      recordAdminActivity(req, req.user, {
        action: "marketplace.product.stock",
        actionLabel: "Added marketplace stock",
        targetType: "marketplace_product",
        targetId: product.id,
        targetLabel: product.name,
        detail: `Stock is now ${product.stock}`,
      });
      return res.json({ product });
    } catch (error) {
      return failMarketplace(res, error);
    }
  },
);

app.delete(
  "/api/admin/marketplace/products/:id",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    try {
      const result = deleteProduct({
        id: String(req.params.id),
        actorId: req.user.id,
      });
      recordAdminActivity(req, req.user, {
        action: result.removed
          ? "marketplace.product.delete"
          : "marketplace.product.disable",
        actionLabel: result.removed
          ? "Deleted marketplace product"
          : "Disabled marketplace product",
        targetType: "marketplace_product",
        targetId: String(req.params.id),
        detail: result.message,
      });
      return res.json(result);
    } catch (error) {
      return failMarketplace(res, error);
    }
  },
);

app.get(
  "/api/admin/marketplace/purchases",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const { limit, offset } = pagination(req);
    return res.json(
      listAllPurchasesForAdmin({
        search: querySearch(req),
        limit,
        offset,
      }),
    );
  },
);

app.get(
  "/api/admin/marketplace/products/:id/purchases",
  authMiddleware,
  adminMiddleware,
  (req, res) => {
    const { limit, offset } = pagination(req, 25);
    return res.json({
      items: listPurchasesForProduct({
        productId: String(req.params.id),
        limit,
        offset,
      }),
    });
  },
);

/* ---- Settings: profile, preferences, security, privacy, system ---------- */

app.get("/api/admin/settings", authMiddleware, adminMiddleware, (req, res) => {
  const user = getUserById(req.user.id);
  const paymentSummary = getAdminPaymentSummary();
  const paymentProvider = describeNeuraPayConfig();
  const provider = providerStatus();

  let database = { connected: false, path: "", users: 0 };
  try {
    const row = db.prepare("SELECT COUNT(*) AS c FROM users").get();
    database = {
      connected: true,
      path: DATABASE_PATH,
      users: Number(row?.c || 0),
    };
  } catch (error) {
    database = {
      connected: false,
      path: DATABASE_PATH,
      users: 0,
      error: String(error?.message || error),
    };
  }

  return res.json({
    profile: {
      id: user.id,
      fullName: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      avatar: user.profileData?.avatar || null,
      emailVerified: Boolean(user.emailVerifiedAt),
      createdAt: user.createdAt,
    },
    preferences: {
      theme: "light",
      sidebarCollapsed: false,
      interfaceScale: 100,
      tableDensity: "comfortable",
      twoFactorEnabled: false,
      securityAlerts: true,
      ...(user.preferences || {}),
    },
    sessions: listUserSessions(user.id).map((session) => ({
      ...session,
      current: session.id === req.sessionId,
    })),
    security: {
      twoFactorAvailable: false,
      twoFactorEnabled: Boolean(user.preferences?.twoFactorEnabled),
      passwordChangedAt: null,
      recentLogins: listActivityLogs({
        actorId: user.id,
        limit: 10,
        offset: 0,
      }).items,
    },
    payments: {
      provider: paymentProvider.name || "NeuraPay",
      mode: paymentProvider.mode,
      configured: paymentProvider.configured,
      missing: paymentProvider.missing || [],
      webhooks: paymentSummary.webhooks,
      accounts: paymentSummary.accounts,
      deposits: paymentSummary.deposits,
    },
    system: {
      server: {
        ok: true,
        node: process.version,
        uptimeSeconds: Math.round(process.uptime()),
      },
      database,
      inventoryProvider: provider,
      paymentProvider: {
        name: paymentProvider.name || "NeuraPay",
        configured: paymentProvider.configured,
        mode: paymentProvider.mode,
      },
      maintenanceMode: Boolean(user.preferences?.maintenanceMode),
      checkedAt: new Date().toISOString(),
    },
  });
});

app.put("/api/admin/settings/profile", authMiddleware, adminMiddleware, (req, res) => {
  const name = String(req.body.fullName || "").trim();
  const phone = String(req.body.phone || "").trim();
  const avatar = req.body.avatar === undefined ? undefined : String(req.body.avatar);

  if (name.length < 2 || name.length > 80) {
    return fail(
      res,
      400,
      "INVALID_NAME",
      "Full name must be between 2 and 80 characters.",
    );
  }
  if (phone && !/^\+?[0-9][0-9\s()-]{6,19}$/.test(phone)) {
    return fail(res, 400, "INVALID_PHONE", "Enter a valid phone number.");
  }
  if (avatar !== undefined && avatar.length > 400_000) {
    return fail(
      res,
      400,
      "AVATAR_TOO_LARGE",
      "That image is too large. Choose one under 300 KB.",
    );
  }
  const phoneOwner = getUserByPhone(phone);
  if (phoneOwner && phoneOwner.id !== req.user.id) {
    return fail(
      res,
      409,
      "PHONE_ALREADY_EXISTS",
      "That phone number belongs to another account.",
    );
  }
  const email = String(req.body.email || "").trim().toLowerCase();
  if (email && email !== String(req.user.email || "").toLowerCase()) {
    return fail(
      res,
      409,
      "EMAIL_CHANGE_NOT_ALLOWED",
      "The sign-in email is tied to this account's history and cannot be changed here. Contact a super administrator to move the account.",
    );
  }

  const updated = updateUserContact({ userId: req.user.id, name, phone, avatar });
  recordAdminActivity(req, req.user, {
    action: "profile.updated",
    actionLabel: "Administrator profile updated",
    targetType: "user",
    targetId: req.user.id,
    targetLabel: updated.email,
  });
  return res.json({ ok: true, profile: safeUser(updated) });
});

app.put("/api/admin/settings/preferences", authMiddleware, adminMiddleware, (req, res) => {
  const allowed = {
    theme: ["light", "dark"],
    tableDensity: ["comfortable", "compact"],
  };
  const patch = {};

  for (const key of ["theme", "tableDensity"]) {
    if (req.body[key] === undefined) continue;
    const value = String(req.body[key]);
    if (!allowed[key].includes(value)) {
      return fail(res, 400, "INVALID_PREFERENCE", `Invalid ${key}.`);
    }
    patch[key] = value;
  }
  if (req.body.sidebarCollapsed !== undefined) {
    patch.sidebarCollapsed = Boolean(req.body.sidebarCollapsed);
  }
  if (req.body.interfaceScale !== undefined) {
    const scale = Number(req.body.interfaceScale);
    if (![90, 100, 110, 125].includes(scale)) {
      return fail(
        res,
        400,
        "INVALID_PREFERENCE",
        "Choose an interface scale of 90%, 100%, 110% or 125%.",
      );
    }
    patch.interfaceScale = scale;
  }
  for (const key of ["twoFactorEnabled", "securityAlerts", "maintenanceMode"]) {
    if (req.body[key] !== undefined) patch[key] = Boolean(req.body[key]);
  }

  const preferences = updateUserPreferences(req.user.id, patch);
  if (patch.twoFactorEnabled !== undefined) {
    recordAdminActivity(req, req.user, {
      action: "security.two_factor_changed",
      actionLabel: patch.twoFactorEnabled
        ? "Two-factor authentication enabled"
        : "Two-factor authentication disabled",
      targetType: "user",
      targetId: req.user.id,
      targetLabel: req.user.email,
    });
  }
  if (patch.maintenanceMode !== undefined) {
    recordAdminActivity(req, req.user, {
      action: "system.maintenance_mode",
      actionLabel: patch.maintenanceMode
        ? "Maintenance mode enabled"
        : "Maintenance mode disabled",
      targetType: "system",
      targetLabel: "Storefront",
    });
  }
  return res.json({ ok: true, preferences });
});

app.delete("/api/admin/settings/sessions", authMiddleware, adminMiddleware, (req, res) => {
  const removed = deleteOtherSessions(req.user.id, req.sessionId);
  recordAdminActivity(req, req.user, {
    action: "security.other_sessions_ended",
    actionLabel: "Other sessions signed out",
    targetType: "user",
    targetId: req.user.id,
    targetLabel: req.user.email,
    detail: `${removed} session(s) ended.`,
  });
  return res.json({ ok: true, removed });
});

app.delete("/api/admin/settings/sessions/:id", authMiddleware, adminMiddleware, (req, res) => {
  const removed = deleteSessionById(req.user.id, req.params.id);
  if (!removed) {
    return fail(res, 404, "NOT_FOUND", "That session is no longer active.");
  }
  recordAdminActivity(req, req.user, {
    action: "security.session_revoked",
    actionLabel: "Session terminated",
    targetType: "user",
    targetId: req.user.id,
    targetLabel: req.user.email,
  });
  return res.json({ ok: true });
});

/* ------------------------------------------------------------------ *
 * Numbers: purchase, list and verification-code polling.
 *
 * A number and the SMS it receives are server-owned facts. The provider API
 * key never leaves this process, the balance is debited here (not in the
 * browser), and a purchase is only recorded once the provider has actually
 * issued a real number. Nothing on this path fabricates a number or a code.
 * ------------------------------------------------------------------ */

function formatTransactionDate(date = new Date()) {
  return `${date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })}, ${date.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })}`;
}

/**
 * Find one catalogue variant and its provider COST.
 *
 * `variantId` is optional: without it the cheapest in-stock variant for the
 * service in that country is used, matching the first offer the Buy page shows.
 *
 * @returns {{cost:number, variantId:string, count:number}|null}
 */
function findCatalogueVariant(payload, countrySlug, serviceId, variantId) {
  const services = payload?.[countrySlug]?.[serviceId];
  if (!services || typeof services !== "object") return null;

  const entries = Object.entries(services)
    .filter(([, info]) => info && typeof info === "object")
    .map(([id, info]) => ({ variantId: id, ...info }));

  if (variantId) {
    const match = entries.find((entry) => entry.variantId === variantId);
    if (!match) return null;
    const cost = Number(match.cost);
    const count = Number(match.count);
    return Number.isFinite(cost) && cost > 0
      ? { cost, variantId, count: Number.isFinite(count) ? count : 0 }
      : null;
  }

  const inStock = entries
    .filter((entry) => Number(entry.count) > 0 && Number(entry.cost) > 0)
    .sort((left, right) => Number(left.cost) - Number(right.cost));
  if (inStock.length === 0) return null;

  return {
    cost: Number(inStock[0].cost),
    variantId: inStock[0].variantId,
    count: Number(inStock[0].count),
  };
}

/**
 * Resolve the price to charge for one variant, from the provider catalogue and
 * server/pricing.js - never from the request body.
 *
 * The browser's `price` is only compared against the result (PRICE_CHANGED) so
 * a user can neither underpay nor be surprised by a new price. A variant whose
 * cost leaves no profit is refused by name, with the actual cost, instead of
 * silently charging a different amount.
 */
async function quotePurchasePrice({
  countrySlug,
  serviceId,
  variantId,
  providerService,
}) {
  let payload = pricesCache.payload;
  if (
    payload === null ||
    Date.now() - pricesCache.fetchedAt >= PRICES_CACHE_TTL_MS
  ) {
    try {
      payload = await loadPrices();
    } catch {
      // A stale catalogue still gives a real (if possibly old) price. Only an
      // empty cache is fatal, and that is reported as "unavailable" below.
      payload = pricesCache.payload;
    }
  }

  if (!payload) {
    return {
      error: {
        status: 503,
        code: "PRICES_UNAVAILABLE",
        message:
          "Prices are temporarily unavailable. Please try again in a moment.",
      },
    };
  }

  // An administrator can switch a whole service off from the admin console.
  // The Buy page hides it, and this keeps a stale tab or a direct API call from
  // buying it anyway.
  if (getServiceAvailability().get(serviceId) === false) {
    return {
      error: {
        status: 409,
        code: "SERVICE_DISABLED",
        message:
          "That service is not available right now. Please choose another.",
      },
    };
  }

  // Variants live under the card's CATALOGUE service: "gmail" is sold from the
  // google_* variants because ACC has no gmail entry, so looking up the body's
  // id directly would report every Gmail offer as unavailable.
  const catalogueService = resolveCatalogueService(serviceId) || serviceId;
  const variant = findCatalogueVariant(
    payload,
    countrySlug,
    catalogueService,
    variantId,
  );
  if (!variant) {
    return {
      error: {
        status: 409,
        code: "OFFER_UNAVAILABLE",
        message:
          "That offer is no longer available. Please go back and choose again.",
      },
    };
  }

  const priced = priceVariant({
    cost: variant.cost,
    serviceId,
    variantId: variant.variantId,
    countrySlug,
  });
  if (!priced) {
    return {
      error: {
        status: 409,
        code: "OFFER_UNAVAILABLE",
        message:
          "That offer has no usable price right now. Please choose another.",
      },
    };
  }

  // Profit = price - provider cost - fees. A sale that does not reach the
  // configured minimum profit is refused LOUDLY (and reported on
  // /api/prices/audit) rather than being sold at a loss or re-priced silently.
  if (priced.status === "below-min-profit") {
    console.warn(
      `[pricing] refusing purchase: ${serviceId}/${variant.variantId} in ${countrySlug} ` +
        `costs ?${priced.cost} but would sell at ?${priced.price} (profit ?${priced.profit}).`,
    );
    return {
      error: {
        status: 409,
        code: "PRICE_NOT_PROFITABLE",
        message:
          `This number can no longer be sold: the provider now charges ?${priced.cost.toLocaleString()}. ` +
          "Please choose another service.",
      },
    };
  }

  // The provider may not know the mapped service code at all. Checking here
  // costs nothing (the stock payload is already cached upstream) and replaces
  // a confusing NO_NUMBERS after the balance check with a clear answer.
  if (providerService) {
    const offered = await providerOffersService(countrySlug, providerService);
    if (offered === false) {
      return {
        error: {
          status: 409,
          code: "SERVICE_NOT_AVAILABLE",
          message:
            "The provider does not offer this service for that country yet. Please choose another.",
        },
      };
    }
  }

  return { price: priced.price, variant, priced };
}

/**
 * Does the provider's stock payload for this country contain a variant of this
 * service code? `true` / `false` when the payload was readable, `null` when it
 * could not be checked (in which case the purchase is NOT blocked: the provider
 * still has the final say).
 */
async function providerOffersService(countrySlug, providerService) {
  const code = String(providerService || "").toLowerCase();
  if (!code) return null;

  const iso = (() => {
    try {
      return resolveProviderCountry(countrySlug);
    } catch {
      return countrySlug;
    }
  })();
  if (!iso) return null;

  try {
    const stock = await getYankeeNumbersStatus(iso);
    const keys = Object.keys(stock || {});
    if (keys.length === 0) return null;
    return keys.some((key) => {
      const base = key.toLowerCase().replace(/_\d+$/, "");
      return base === code || base.startsWith(`${code}_`);
    });
  } catch {
    return null;
  }
}

// A purchase is not idempotent upstream, so two requests carrying the same
// Idempotency-Key (a double click, or a retry after a dropped response) must not
// buy two numbers. The first request owns the key; the others wait for its
// outcome and are then answered with the same result.
const purchaseInflight = new Map();
const PURCHASE_DEDUPE_MS = 5 * 60 * 1000;

function prunePurchaseInflight() {
  const cutoff = Date.now() - PURCHASE_DEDUPE_MS;
  for (const [key, entry] of purchaseInflight) {
    if (entry.settledAt && entry.settledAt < cutoff) purchaseInflight.delete(key);
  }
}

app.get("/api/numbers", authMiddleware, (req, res) => {
  const user = getUserById(req.user.id);
  return res.json({ numbers: user?.numbers ?? [] });
});

app.get("/api/transactions", authMiddleware, (req, res) => {
  const user = getUserById(req.user.id);
  return res.json({ transactions: user?.transactions ?? [] });
});

/**
 * Debit the wallet and record a number the provider has ALREADY issued.
 *
 * Called only after a real allocation, so every failure before this point costs
 * the user nothing, and this function has no early returns that could leave the
 * provider's number unrecorded.
 */
function recordPurchase({
  userId,
  allocation,
  idempotencyKey,
  chargePrice,
  providerCost,
  countryCode,
  countrySlug,
  countryName,
  serviceId,
  serviceName,
  mapping,
  variantId,
}) {
  const now = new Date();
  const displayService = serviceName || mapping.displayName || serviceId;
  // Audit trail: what the number cost us vs. what was charged. Kept on the
  // user's own record (no provider cost is ever sent to a different user).
  const margin =
    Number.isFinite(Number(providerCost)) && Number(providerCost) > 0
      ? chargePrice - Number(providerCost)
      : null;

  const purchasedNumber = {
    id: allocation.activationId,
    number: allocation.phone,
    countryCode: countryCode.toLowerCase(),
    countrySlug,
    countryName: countryName || countryCode.toUpperCase(),
    service: displayService,
    serviceId,
    variantId,
    providerService: mapping.providerService,
    price: `?${chargePrice.toLocaleString()}`,
    priceValue: chargePrice,
    providerCost: margin === null ? null : Number(providerCost),
    profit: margin,
    orderId: allocation.activationId,
    status: "WAITING",
    // Set when the provider stops listening for this activation.
    closedReason: null,
    code: null,
    codeReceived: false,
    receivedAt: null,
    dateStr: formatTransactionDate(now),
    createdAt: now.toISOString(),
  };

  const transaction = {
    id: `purchase-${allocation.activationId}`,
    type: "purchase",
    title: `${displayService} number ${allocation.phone}`,
    amount: -chargePrice,
    status: "SUCCESSFUL",
    path: "/my-numbers",
    reference: allocation.activationId,
    date: purchasedNumber.dateStr,
    createdAt: now.getTime(),
  };

  // The debit is the authoritative one. `baseBalance` was read BEFORE the
  // provider call, so it could be stale if another purchase settled meanwhile -
  // debitWallet() re-reads and subtracts in a single statement that refuses to
  // go below zero. That is what makes three simultaneous purchases safe.
  const debit = debitWallet({
    userId,
    amount: chargePrice,
    reason: LEDGER_REASONS.PURCHASE,
    reference: allocation.activationId,
    metadata: {
      serviceId,
      countrySlug,
      variantId,
      providerService: mapping.providerService,
      providerCost: margin === null ? null : Number(providerCost),
    },
  });

  // The number EXISTS upstream by now, so it must be recorded even if the debit
  // was refused for insufficient funds: otherwise the user paid nothing and the
  // number is lost, and support has no record of it. `insufficientFunds` marks
  // exactly that case for reconciliation instead of silently pretending it was
  // free.
  const storedNumber = debit.ok
    ? purchasedNumber
    : {
        ...purchasedNumber,
        unpaid: true,
        paymentStatus: "INSUFFICIENT_FUNDS",
      };

  appendUserNumber(userId, storedNumber);
  const updatedUser = debit.ok
    ? appendUserTransaction(userId, transaction)
    : getUserById(userId);

  const body = {
    number: storedNumber,
    balance: Number(debit.balance),
    transaction: debit.ok ? transaction : null,
    user: safeUser(updatedUser),
    insufficientFunds: !debit.ok,
  };

  if (idempotencyKey) {
    const entry = purchaseInflight.get(`${userId}:${idempotencyKey}`);
    if (entry) entry.resolve(201, body);
  }

  return body;
}

app.post("/api/numbers/purchase", authMiddleware, async (req, res) => {
  const serviceId = String(
    req.body?.serviceId ?? req.body?.service ?? "",
  ).trim();
  const countryCode = String(
    req.body?.countryCode ?? req.body?.country ?? "",
  ).trim();
  // The catalogue's country slug (e.g. "nigeria") locates the entry whose price
  // is charged. It normally matches countryCode, but the catalogue has its own
  // keying, so the client sends it explicitly.
  const countrySlug =
    String(req.body?.countrySlug ?? "").trim() || countryCode.toLowerCase();
  // Which catalogue variant (price tier) the user chose, e.g. "virtual34".
  const variantId = String(req.body?.variantId ?? "").trim();
  const serviceName = String(req.body?.serviceName ?? "").trim();
  const countryName = String(req.body?.countryName ?? "").trim();

  // The body's price is OPTIONAL. It is display-only: the charge always comes
  // from quotePurchasePrice() below, never from the browser. Requiring it turned
  // a perfectly valid request (any API client that omits a display hint) into
  // "A valid price is required to buy a number." even though the server had
  // already looked up the real price. A malformed value is still refused, so a
  // NaN can never reach the comparison further down.
  const rawPrice = req.body?.price;
  const hasClientPrice =
    rawPrice !== undefined && rawPrice !== null && rawPrice !== "";
  const price = hasClientPrice ? Number(rawPrice) : 0;

  if (!serviceId || !countryCode) {
    return fail(
      res,
      400,
      "INVALID_INPUT",
      "A service and a country are required to buy a number.",
    );
  }

  if (hasClientPrice && (!Number.isFinite(price) || price <= 0)) {
    return fail(
      res,
      400,
      "INVALID_PRICE",
      "The price sent with this request is not valid.",
    );
  }

  if (!API_KEY) {
    return fail(
      res,
      503,
      "PROVIDER_NOT_CONFIGURED",
      "Add YANKEE_API_KEY to configure number purchases.",
    );
  }

  // The provider issues numbers under its OWN service codes. Refuse rather than
  // guess when we do not know the mapping - a guessed code would return a number
  // for the wrong service.
  const mapping = resolveProviderService(serviceId);
  if (!mapping) {
    const blocked = getBlockedReason(serviceId);
    return fail(
      res,
      400,
      "SERVICE_NOT_SUPPORTED",
      blocked ||
        `The provider does not have a verified mapping for "${serviceId}", so a number cannot be issued for it yet.`,
    );
  }

  // A service without a configured tier has no selling price; never fall back
  // to the provider cost for it.
  if (!resolveTierKey(serviceId, variantId)) {
    return fail(
      res,
      400,
      "SERVICE_NOT_PRICED",
      getBlockedReason(serviceId) ||
        `"${serviceId}" does not have a selling price configured, so it cannot be bought yet.`,
    );
  }

  // The charge comes from the provider catalogue + our price tiers, NEVER from
  // the body.
  const quote = await quotePurchasePrice({
    countrySlug,
    serviceId,
    variantId,
    providerService: mapping.providerService,
  });
  if (quote.error) {
    return fail(
      res,
      quote.error.status,
      quote.error.code,
      quote.error.message,
    );
  }
  // Every figure the customer sees comes from this quote: the debit below uses
  // chargePrice (never the body), and it is the same number GET /api/prices
  // attaches to the variant.
  const chargePrice = quote.price;
  const providerCost = quote.priced.cost;

  // A page still showing a different figure must be corrected before anything
  // is bought or charged. Only compares when a price was actually sent.
  if (hasClientPrice && price !== chargePrice) {
    return fail(
      res,
      409,
      "PRICE_CHANGED",
      `The price for this number has changed to ?${chargePrice.toLocaleString()}. Please review and confirm again.`,
    );
  }

  // ---- Idempotency -------------------------------------------------------
  // A purchase is not idempotent upstream, so a double click or a retry after a
  // dropped response must never buy a second number. The first request owns the
  // key; later ones wait for its outcome and replay the same answer.
  const idempotencyKey = String(req.headers["idempotency-key"] || "").trim();
  const key = idempotencyKey ? `${req.user.id}:${idempotencyKey}` : "";

  if (key) {
    prunePurchaseInflight();
    const existing = purchaseInflight.get(key);
    if (existing) {
      const settled = await existing.promise.catch(() => null);
      if (settled) return res.status(settled.status).json(settled.body);
      return fail(
        res,
        409,
        "PURCHASE_IN_PROGRESS",
        "This purchase is still being processed. Check My numbers before trying again.",
      );
    }
  }

  let settleKey = null;
  if (key) {
    let settle;
    const entry = {
      settledAt: 0,
      promise: new Promise((resolve) => {
        settle = resolve;
      }),
      resolve: (status, body) => {
        entry.settledAt = Date.now();
        settle({ status, body });
      },
    };
    settleKey = entry.resolve;
    purchaseInflight.set(key, entry);
  }

  // Any exit before a number is recorded settles the key with that failure, so
  // the user's genuine retry (with the same key) is not blocked by a ghost.
  const failPurchase = (status, code, message) => {
    if (settleKey) settleKey(status, { error: code, message });
    return fail(res, status, code, message);
  };

  // Balance is checked here, on the server, before we spend anything upstream.
  // This is an early, friendly refusal only - the REAL guarantee is the atomic
  // debit inside recordPurchase(), which cannot overdraw even when several
  // purchases for this user are in flight at the same time.
  const user = getUserById(req.user.id);
  const currentBalance = Number(user?.walletBalance || 0);
  if (currentBalance < chargePrice) {
    return failPurchase(
      402,
      "INSUFFICIENT_FUNDS",
      "Your wallet balance is not enough to complete this purchase.",
    );
  }

  // Ask the provider for a REAL number. If this fails, no money moves.
  let allocation;
  try {
    allocation = await requestYankeeNumber(
      mapping.providerService,
      countryCode,
    );
  } catch (error) {
    const code = String(error?.code || error?.message || "PROVIDER_ERROR");
    const messages = {
      NO_NUMBERS:
        "No numbers are available for this service and country right now.",
      NO_BALANCE:
        "The provider account is out of credit, so numbers cannot be issued.",
      BAD_KEY: "The provider API key is invalid or inactive.",
      WRONG_SERVICE: "The provider does not offer this service.",
      WRONG_COUNTRY: "The provider does not offer this country.",
      PROVIDER_TIMEOUT: "The provider timed out. Please try again.",
      PROVIDER_NOT_CONFIGURED:
        "Add YANKEE_API_KEY to configure number purchases.",
    };
    return failPurchase(
      error?.name === "TimeoutError" ? 504 : 502,
      code,
      messages[code] ||
        "The provider could not issue a number right now. Please try again.",
    );
  }

  // The provider committed a number: debit and record. From here the number
  // exists upstream, so this work must not be skipped.
  const body = recordPurchase({
    userId: req.user.id,
    allocation,
    idempotencyKey,
    chargePrice,
    providerCost,
    baseBalance: currentBalance,
    countryCode,
    countrySlug,
    countryName,
    serviceId,
    serviceName,
    mapping,
    variantId: quote.variant.variantId,
  });

  // A number WAS issued, but the wallet could not cover it (another purchase
  // settled first). Answer 402 so the client shows a payment problem instead of
  // a green "number purchased", while the number stays recorded for support.
  return res.status(body.insufficientFunds ? 402 : 201).json(body);
});

// How long WE wait for the SMS before telling the user the number expired. The
// provider expires activations on its own schedule; this only bounds the
// waiting UI so it cannot spin forever on a number nobody will text.
const ACTIVATION_WAIT_MINUTES = Number(process.env.ACTIVATION_WAIT_MINUTES) || 20;

/**
 * Check one purchased number's activation at the provider.
 *
 * This is a READ. It never charges, and it never changes the activation at the
 * provider - releasing a finished activation is done once, in finalizeNumber.
 */
app.post("/api/numbers/:id/verify", authMiddleware, async (req, res) => {
  const activationId = String(req.params.id || "").trim();
  if (!activationId) {
    return fail(res, 400, "INVALID_INPUT", "A number id is required.");
  }

  const user = getUserById(req.user.id);
  const record = (user?.numbers ?? []).find(
    (entry) => entry.id === activationId,
  );
  if (!record) {
    return fail(
      res,
      404,
      "NUMBER_NOT_FOUND",
      "That number does not belong to your account.",
    );
  }

  // A stored code is final: return it without calling the provider again. The
  // provider has already been released for it, so polling it would only fail.
  if (record.code) {
    return res.json({
      status: "CODE_RECEIVED",
      code: record.code,
      receivedAt: record.receivedAt || null,
    });
  }

  // Closed records (cancelled/expired) carry no further ticks.
  if (record.status === "CANCELLED" || record.status === "EXPIRED") {
    return res.json({
      status: record.status,
      code: null,
      receivedAt: null,
    });
  }

  if (!API_KEY) {
    return fail(
      res,
      503,
      "PROVIDER_NOT_CONFIGURED",
      "Add YANKEE_API_KEY to fetch verification codes.",
    );
  }

  let status;
  try {
    status = await getYankeeActivationStatus(activationId);
  } catch (error) {
    const code = String(error?.code || error?.message || "PROVIDER_ERROR");
    const status5xx = error?.name === "TimeoutError" ? 504 : 502;

    // The provider no longer knows this activation, so no SMS can arrive on it.
    // Report a terminal state instead of a retryable error that would leave the
    // user polling a dead number.
    if (code === "NO_ACTIVATION") {
      const patch = { status: "EXPIRED", closedReason: "NO_ACTIVATION" };
      updateUserNumber(user.id, activationId, patch);
      return res.json({ status: "EXPIRED", code: null, receivedAt: null });
    }

    return fail(
      res,
      status5xx,
      code,
      code === "PROVIDER_TIMEOUT"
        ? "The provider timed out. Please try again."
        : "Could not reach the verification provider. Please try again.",
    );
  }

  if (status.status === "CODE_RECEIVED" && status.code) {
    const receivedAt = new Date().toISOString();
    updateUserNumber(user.id, activationId, {
      status: "CODE_RECEIVED",
      code: status.code,
      codeReceived: true,
      receivedAt,
    });
    return res.json({
      status: "CODE_RECEIVED",
      code: status.code,
      receivedAt,
    });
  }

  // Everything the provider says that is not a waiting state means it has
  // stopped listening on this activation.
  const terminal = {
    STATUS_CANCEL: "CANCELLED",
    CANCELLED: "CANCELLED",
    STATUS_EXPIRED: "EXPIRED",
    EXPIRED: "EXPIRED",
    STATUS_FINISH: "COMPLETED",
    STATUS_FINISHED: "COMPLETED",
    FINISHED: "COMPLETED",
    STATUS_USED: "COMPLETED",
  }[status.status];

  if (terminal) {
    updateUserNumber(user.id, activationId, {
      status: terminal,
      closedReason: status.status,
    });
    return res.json({ status: terminal, code: null, receivedAt: null });
  }

  // An unrecognised provider answer is a waiting state, not a failure: throwing
  // here would stop the poll and show an error for a number that may still
  // receive its SMS.
  const isWaiting =
    status.status === "WAITING" || /^STATUS_(WAIT|WAITING)/.test(status.status);
  if (!isWaiting) {
    return res.json({ status: "WAITING", code: null, receivedAt: null });
  }

  // We stop waiting after our own timeout even if the provider still says
  // WAITING, so the UI can offer a new number instead of spinning forever.
  const startedAt = new Date(record.createdAt || 0).getTime();
  const waitedMs = Number.isFinite(startedAt)
    ? Date.now() - startedAt
    : ACTIVATION_WAIT_MINUTES * 60 * 1000;
  if (waitedMs > ACTIVATION_WAIT_MINUTES * 60 * 1000) {
    updateUserNumber(user.id, activationId, {
      status: "EXPIRED",
      closedReason: "WAIT_TIMEOUT",
    });
    return res.json({ status: "EXPIRED", code: null, receivedAt: null });
  }

  return res.json({ status: "WAITING", code: null, receivedAt: null });
});

app.post("/api/numbers/:id/cancel", authMiddleware, async (req, res) => {
  const activationId = String(req.params.id || "").trim();
  const user = getUserById(req.user.id);
  const record = (user?.numbers ?? []).find(
    (entry) => entry.id === activationId,
  );
  if (!record) {
    return fail(
      res,
      404,
      "NUMBER_NOT_FOUND",
      "That number does not belong to your account.",
    );
  }

  if (record.status === "CANCELLED") {
    return res.json({ ok: true, status: "CANCELLED", alreadyClosed: true });
  }

  if (!API_KEY) {
    return fail(
      res,
      503,
      "PROVIDER_NOT_CONFIGURED",
      "Add YANKEE_API_KEY to cancel activations.",
    );
  }

  // A code that already arrived means the number was used, so there is nothing
  // to refund and nothing left to cancel.
  if (record.code) {
    return fail(
      res,
      409,
      "CODE_ALREADY_RECEIVED",
      "This number already received its verification code, so it cannot be cancelled.",
    );
  }

  let confirmation;
  try {
    confirmation = await setYankeeActivationStatus(activationId, 8);
  } catch (error) {
    const code = String(error?.code || error?.message || "PROVIDER_ERROR");
    return fail(
      res,
      error?.name === "TimeoutError" ? 504 : 502,
      code,
      "The provider refused the cancellation. Please try again.",
    );
  }

  // The provider answers ACCESS_CANCEL when it accepted the release (and
  // refunded its own balance). Anything else is a refusal we must not dress up
  // as a successful cancellation.
  if (!String(confirmation || "").startsWith("ACCESS_CANCEL")) {
    return fail(
      res,
      502,
      String(confirmation || "PROVIDER_REFUSED"),
      "The provider refused the cancellation. Please try again.",
    );
  }

  const cancelledAt = new Date().toISOString();
  const charged = Number(record.priceValue ?? 0);

  // The provider accepted the release and refunded ITS OWN balance, so the
  // customer is refunded the exact amount they were charged for this number
  // (the recorded priceValue, not today's catalogue price).
  //
  // creditWallet() - not a balance overwrite - because it writes the ledger row
  // in the same transaction and is keyed on (user, reference "refund:<id>",
  // reason), so a repeated release can never refund twice. It also removes the
  // old read-then-write: a number purchase committing in between would have been
  // erased by writing back a stale `existingBalance + charged`.
  if (Number.isFinite(charged) && charged > 0) {
    creditWallet({
      userId: user.id,
      amount: charged,
      reason: LEDGER_REASONS.REFUND,
      reference: `refund:${activationId}`,
      metadata: { activationId, service: record.service || null },
    });
  }

  if (Number.isFinite(charged) && charged > 0) {
    appendUserTransaction(user.id, {
      id: `refund-${activationId}`,
      type: "refund",
      title: `Refund - ${record.service || "Number"} ${record.number || ""}`.trim(),
      amount: charged,
      status: "SUCCESSFUL",
      path: "/my-numbers",
      reference: activationId,
      date: formatTransactionDate(new Date(cancelledAt)),
      createdAt: Date.now(),
    });
  }

  const updated = updateUserNumber(user.id, activationId, {
    status: "CANCELLED",
    closedReason: "CANCELLED",
    cancelledAt,
    refundedAmount: Number.isFinite(charged) ? charged : 0,
  });

  // The balance is read back AFTER the credit: the refund above is the only
  // change, so this figure is the authoritative post-refund wallet.
  return res.json({
    ok: true,
    status: "CANCELLED",
    refunded: Number.isFinite(charged) ? charged : 0,
    balance: Number(
      updated?.walletBalance ?? getUserById(user.id)?.walletBalance ?? 0,
    ),
  });
});

app.post("/api/auth/forgot-password", async (req, res) => {
  const email = String(req.body.email || "")
    .trim()
    .toLowerCase();
  const key = rateLimitKey(req.ip, email);

  if (applyRateLimit(resetRateMap, key, 5, 60_000)) {
    return fail(
      res,
      429,
      "TOO_MANY_ATTEMPTS",
      "Too many password reset requests. Please try again later.",
    );
  }

  if (!validateEmail(email)) {
    return fail(
      res,
      400,
      "INVALID_EMAIL",
      "Please enter a valid email address.",
    );
  }

  if (!isEmailConfigured()) {
    return fail(
      res,
      503,
      "EMAIL_NOT_CONFIGURED",
      "Password reset email is temporarily unavailable. Please try again later.",
    );
  }

  const user = getUserByEmail(email);

  // Same answer whether or not the address is registered. Returning "no such
  // account" would let anyone test which emails have a Panda Number account.
  const genericResponse = () =>
    res.json({
      message:
        "If an account exists for this email, a password reset link has been sent.",
    });

  if (!user) return genericResponse();

  const resetToken = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  invalidatePasswordResetTokensForUser(user.id);
  invalidatePasswordResetCodesForUser(user.id);
  createPasswordResetToken({
    userId: user.id,
    tokenHash: hashToken(resetToken),
    expiresAt,
  });

  const frontendBase =
    process.env.FRONTEND_URL ||
    process.env.APP_URL ||
    "https://panda-numb.vercel.app";
  let resetUrl;
  try {
    const frontendUrl = new URL(frontendBase);
    const isLocalHost =
      frontendUrl.hostname === "localhost" ||
      frontendUrl.hostname === "127.0.0.1" ||
      frontendUrl.hostname === "0.0.0.0";
    if (
      (process.env.NODE_ENV === "production" &&
        (frontendUrl.protocol !== "https:" || isLocalHost)) ||
      !["http:", "https:"].includes(frontendUrl.protocol)
    ) {
      throw new Error("INVALID_FRONTEND_URL");
    }
    frontendUrl.pathname = "/reset-password";
    frontendUrl.search = "";
    frontendUrl.hash = "";
    frontendUrl.searchParams.set("token", resetToken);
    resetUrl = frontendUrl.toString();
  } catch {
    console.error(
      "[auth] invalid password reset frontend URL; using Vercel app",
    );
    const frontendUrl = new URL(
      "https://panda-numb.vercel.app/reset-password",
    );
    frontendUrl.searchParams.set("token", resetToken);
    resetUrl = frontendUrl.toString();
  }

  const delivery = await sendPasswordResetLinkEmail(email, {
    resetUrl,
    expiresInMinutes: 15,
  });
  if (!delivery?.delivered) {
    invalidatePasswordResetTokensForUser(user.id);
    console.error(
      "[auth] password reset link delivery failed:",
      delivery?.reason || "UNKNOWN",
    );
    return fail(
      res,
      503,
      "EMAIL_DELIVERY_FAILED",
      "The password reset email could not be sent. Please try again later.",
    );
  }

  return genericResponse();
});

/**
 * Step C - check the six-digit code.
 *
 * On success a SHORT-LIVED SINGLE-USE TOKEN is issued. The code itself is then
 * spent: knowing six digits must not be permanent permission to set a new
 * password, and the token can be invalidated the moment it is used.
 */
app.post("/api/auth/verify-reset-code", async (req, res) => {
  const email = String(req.body.email || "")
    .trim()
    .toLowerCase();
  const code = String(req.body.code || "").trim();
  const key = `verify:${rateLimitKey(req.ip, email)}`;

  if (applyRateLimit(resetCodeVerifyRateMap, key, 10, 60_000)) {
    return fail(
      res,
      429,
      "TOO_MANY_ATTEMPTS",
      "Too many code attempts. Please wait a minute and try again.",
    );
  }

  if (!validateEmail(email)) {
    return fail(
      res,
      400,
      "INVALID_EMAIL",
      "Please enter a valid email address.",
    );
  }

  if (!/^\d{6}$/.test(code)) {
    return fail(
      res,
      400,
      "INVALID_CODE",
      "Reset code must be a 6-digit number.",
    );
  }

  // Deliberately the same message for "unknown email" and "no code": the
  // caller already knows the address they typed, and a different answer would
  // reveal whether it is registered.
  const invalidCode = () =>
    fail(
      res,
      400,
      "INVALID_CODE",
      "The verification code is incorrect or has expired.",
    );

  const user = getUserByEmail(email);
  if (!user) return invalidCode();

  const resetRecord = getLatestPasswordResetCode(user.id);
  if (!resetRecord) return invalidCode();

  if (resetRecord.used_at) {
    return fail(
      res,
      400,
      "CODE_ALREADY_USED",
      "This reset code has already been used. Request a new one.",
    );
  }

  if (resetRecord.verified_at) {
    return fail(
      res,
      400,
      "CODE_ALREADY_USED",
      "This reset code has already been verified. Request a new one.",
    );
  }

  if (new Date(resetRecord.expires_at).getTime() < Date.now()) {
    return fail(
      res,
      400,
      "CODE_EXPIRED",
      "This reset code has expired. Please request a new one.",
    );
  }

  if (Number(resetRecord.attempts || 0) >= 5) {
    return fail(
      res,
      400,
      "CODE_LOCKED",
      "Too many failed attempts. Please request a new code.",
    );
  }

  const isValid = await bcrypt.compare(code, resetRecord.code_hash);
  if (!isValid) {
    incrementPasswordResetAttempts(resetRecord.id);
    return fail(
      res,
      400,
      "INVALID_CODE",
      "The verification code is incorrect or has expired.",
    );
  }

  // 15 minutes is enough to type a new password, and short enough that a leaked
  // token is of little use.
  const resetToken = generateToken();
  const tokenRecord = createPasswordResetToken({
    userId: user.id,
    tokenHash: hashToken(resetToken),
    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  });
  markPasswordResetCodeVerified(resetRecord.id, tokenRecord.id);

  return res.json({
    valid: true,
    // Handed to the browser ONCE, and only after a correct code. It is stored
    // hashed, so the value in the database cannot be used to reset anything.
    resetToken,
    message: "Reset code verified successfully.",
  });
});

/**
 * Steps D + E - set the new password.
 *
 * Authentication here is the reset TOKEN, never the six-digit code: the code
 * was already exchanged for the token in verify-reset-code.
 *
 * Accepts either:
 *   { resetToken, newPassword }
 *   { email, code, newPassword }   (verified server-side in one step)
 * The second form exists so a client that skipped the explicit verify step
 * still cannot change a password with only a code - the code is checked here,
 * spent, and exchanged for the same one-time path.
 */
app.post("/api/auth/reset-password", async (req, res) => {
  const resetToken = String(req.body.resetToken || "").trim();
  const email = String(req.body.email || "")
    .trim()
    .toLowerCase();
  const code = String(req.body.code || "").trim();
  const newPassword = String(req.body.newPassword || "");

  if (!validatePassword(newPassword)) {
    return fail(
      res,
      400,
      "WEAK_PASSWORD",
      "Password must contain uppercase, lowercase, number and special character.",
    );
  }

  if (!resetToken && (!email || !code)) {
    return fail(
      res,
      400,
      "INVALID_REQUEST",
      "A verification session is required. Please verify your code again.",
    );
  }

  // ---- Path 1: the token from verify-reset-code -------------------------
  if (resetToken) {
    const record = getPasswordResetTokenByHash(hashToken(resetToken));

    if (!record) {
      return fail(
        res,
        400,
        "INVALID_TOKEN",
        "This reset link is not valid. Please start again.",
      );
    }

    if (record.used_at) {
      return fail(
        res,
        400,
        "TOKEN_ALREADY_USED",
        "This reset session has already been used. Please start again.",
      );
    }

    if (new Date(record.expires_at).getTime() < Date.now()) {
      return fail(
        res,
        400,
        "TOKEN_EXPIRED",
        "This reset session has expired. Please request a new code.",
      );
    }

    const user = getUserById(record.user_id);
    if (!user) {
      return fail(
        res,
        400,
        "INVALID_TOKEN",
        "This reset link is not valid. Please start again.",
      );
    }

    return applyNewPassword(res, user, newPassword, record.id);
  }

  // ---- Path 2: email + code, verified here ------------------------------
  if (!validateEmail(email) || !/^\d{6}$/.test(code)) {
    return fail(
      res,
      400,
      "INVALID_CODE",
      "The verification code is incorrect or has expired.",
    );
  }

  const user = getUserByEmail(email);
  if (!user) {
    return fail(
      res,
      400,
      "INVALID_CODE",
      "The verification code is incorrect or has expired.",
    );
  }

  const resetRecord = getLatestPasswordResetCode(user.id);
  if (!resetRecord || resetRecord.used_at) {
    return fail(
      res,
      400,
      "INVALID_CODE",
      "The verification code is incorrect or has expired.",
    );
  }

  if (new Date(resetRecord.expires_at).getTime() < Date.now()) {
    return fail(
      res,
      400,
      "CODE_EXPIRED",
      "This reset code has expired. Please request a new one.",
    );
  }

  if (Number(resetRecord.attempts || 0) >= 5) {
    return fail(
      res,
      400,
      "CODE_LOCKED",
      "Too many failed attempts. Please request a new code.",
    );
  }

  // A code already exchanged for a token may not be replayed here.
  if (resetRecord.verified_at) {
    return fail(
      res,
      400,
      "CODE_ALREADY_USED",
      "This reset code has already been used. Request a new one.",
    );
  }

  const isValid = await bcrypt.compare(code, resetRecord.code_hash);
  if (!isValid) {
    incrementPasswordResetAttempts(resetRecord.id);
    return fail(
      res,
      400,
      "INVALID_CODE",
      "The verification code is incorrect or has expired.",
    );
  }

  return applyNewPassword(res, user, newPassword, null, resetRecord.id);
});

/**
 * Save the new password and close every other way into the account.
 *
 * The token/code is marked used BEFORE the password is written, so a failure
 * part-way through cannot leave a reusable reset path behind.
 */
async function applyNewPassword(
  res,
  user,
  newPassword,
  resetTokenId = null,
  resetCodeId = null,
) {
  const passwordHash = await bcrypt.hash(newPassword, 12);

  const token = generateToken();
  if (resetTokenId) {
    const session = completePasswordReset({
      userId: user.id,
      passwordHash,
      resetTokenId,
      sessionToken: token,
    });
    if (!session) {
      return fail(
        res,
        400,
        "TOKEN_EXPIRED",
        "This reset link has expired or has already been used. Please request a new one.",
      );
    }
  } else {
    if (resetCodeId) markPasswordResetUsed(resetCodeId);
    updateUserPassword(user.id, passwordHash);
    invalidatePasswordResetCodesForUser(user.id);
    invalidatePasswordResetTokensForUser(user.id);
    deleteAllSessionsForUser(user.id);
    createSession({ userId: user.id, token });
  }

  return res.json({
    ok: true,
    user: safeUser(getUserById(user.id)),
    token,
    message: "Password reset was successful.",
  });
}

// Proxy routes for the SMS provider and ACC catalogue.
const ROUTES = {
  "/api/sms/balance": { action: "getBalance", params: () => ({}) },
  "/api/sms/stock": {
    action: "getNumbersStatus",
    params: (query) => ({ country: query.country }),
  },
  "/api/sms/number": {
    action: "getNumber",
    params: (query) => ({
      service: query.service,
      country: query.country,
      maxPrice: query.maxPrice,
    }),
  },
  "/api/sms/status": {
    action: "getStatus",
    params: (query) => ({ id: query.id }),
  },
  "/api/sms/set-status": {
    action: "setStatus",
    params: (query) => ({ id: query.id, status: query.status }),
  },
};

// The catalogue is ~8-9 MB and the upstream takes ~100s to produce it, while
// the changes slowly (prices/stock only). Fetching it per request meant the
// browser's client-side timeout fired long before the data arrived, so the Buy
// page always reported "took too long". Cache it in memory and serve the copy.
const PRICES_CACHE_TTL_MS = 10 * 60 * 1000;
const PRICES_UPSTREAM_TIMEOUT_MS = 180 * 1000;
const pricesCache = {
  payload: null,
  fetchedAt: 0,
  inflight: null,
  lastError: null,
};

async function fetchPricesUpstream() {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    PRICES_UPSTREAM_TIMEOUT_MS,
  );
  try {
    const upstream = await fetch(PRICES_URL, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!upstream.ok) {
      const error = new Error(`upstream ${upstream.status}`);
      error.code = "PRICES_UPSTREAM_ERROR";
      throw error;
    }
    return await upstream.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch the catalogue once and keep it in memory, collapsing concurrent
 * callers (including the background warm-up) into a single upstream request.
 * Shared by GET /api/prices and the start-up warm-up below.
 */
function loadPrices() {
  if (!pricesCache.inflight) {
    pricesCache.inflight = fetchPricesUpstream()
      .then((payload) => {
        pricesCache.payload = payload;
        pricesCache.fetchedAt = Date.now();
        pricesCache.lastError = null;
        return payload;
      })
      .catch((error) => {
        pricesCache.lastError = error?.code || error?.message || "UNKNOWN";
        throw error;
      })
      .finally(() => {
        pricesCache.inflight = null;
      });
  }
  return pricesCache.inflight;
}

// Cheap status endpoint for the client. The first catalogue fetch can take ~50s
// (upstream produces ~8.6 MB) and there is no way to show meaningful progress
// from GET /api/prices alone, which just looks like a hang. The Buy page polls
// this instead of re-issuing the huge request, and backs off while it is ready.
//
// "ready" is true as soon as a copy exists, even a stale one: the catalogue
// route serves stale data rather than failing, so the UI must not keep waiting.
//
// MUST be registered BEFORE "/api/prices": Express 5 path-to-regexp matches
// "/api/prices" against the longer "/api/prices/status" as well, so declaring
// it after would make that handler swallow this request and the client would
// get "Cannot GET" instead of a status.
app.get("/api/prices/status", (req, res) => {
  const ready = pricesCache.payload !== null;
  const fresh =
    ready && Date.now() - pricesCache.fetchedAt < PRICES_CACHE_TTL_MS;

  return res.json({
    ready,
    fresh,
    loading: pricesCache.inflight !== null,
    fetchedAt: ready ? pricesCache.fetchedAt : null,
    ageMs: ready ? Date.now() - pricesCache.fetchedAt : null,
    lastError: pricesCache.lastError,
  });
});

// Price audit: what each sold service costs us, what we charge, and the margin.
// Read-only, no keys or provider secrets. `problems` lists every service whose
// provider cost is above the configured price so the operator can see exactly
// what cannot be sold and why (never a silent re-price).
//
// `?full=1&limit=N` includes the per-country variant breakdown. The summary is
// small enough to read by hand; the breakdown is for spot checks.
app.get("/api/prices/audit", (req, res) => {
  const payload = pricesCache.payload;
  if (!payload) {
    return fail(
      res,
      503,
      "PRICES_NOT_READY",
      "The price catalogue is still loading. Try again in a moment.",
    );
  }

  const pricing = getPricingConfig();
  const limit = Math.min(Number(req.query.limit) || 20, 200);
  const full = req.query.full === "1" || req.query.full === "true";

  const services = [];
  const problems = [];

  for (const [serviceId, entry] of Object.entries(SELLABLE_SERVICES)) {
    const tier = getTierConfig(entry.tier);
    const catalogueService = entry.catalogueService || serviceId;
    const rows = [];

    for (const [slug, catalogueServices] of Object.entries(payload)) {
      const variants = catalogueServices?.[catalogueService];
      if (!variants || typeof variants !== "object") continue;
      for (const [variantId, info] of Object.entries(variants)) {
        if (!info || typeof info !== "object") continue;
        if (!(Number(info.count) > 0)) continue;
        const priced = priceVariant(
          { cost: info.cost, serviceId, variantId, countrySlug: slug },
          pricing,
        );
        if (!priced) continue;
        rows.push({
          country: slug,
          variantId,
          providerCost: priced.cost,
          sellingPrice: priced.price,
          profit: priced.profit,
          status: priced.status,
          note: priced.note,
        });
      }
    }

    const inStock = rows.filter((row) => row.status !== "below-min-profit");
    const cheapest = inStock.length
      ? inStock.reduce((a, b) => (a.providerCost <= b.providerCost ? a : b))
      : null;
    const dearest = rows.length
      ? rows.reduce((a, b) => (a.providerCost >= b.providerCost ? a : b))
      : null;
    const blocked = rows.filter((row) => row.status === "below-min-profit");

    services.push({
      serviceId,
      displayName: entry.displayName,
      providerService: entry.provider,
      catalogueService,
      tier: entry.tier,
      tierLabel: tier?.label ?? null,
      mode: tier?.mode ?? null,
      priceWindow: { min: tier?.min ?? null, max: tier?.max ?? null },
      countriesWithStock: new Set(rows.map((row) => row.country)).size,
      variantsInStock: rows.length,
      sellableVariants: inStock.length,
      blockedVariants: blocked.length,
      cheapest: cheapest
        ? { country: cheapest.country, cost: cheapest.providerCost, price: cheapest.sellingPrice, profit: cheapest.profit }
        : null,
      dearest: dearest
        ? { country: dearest.country, cost: dearest.providerCost, price: dearest.sellingPrice, profit: dearest.profit }
        : null,
    });

    blocked.slice(0, limit).forEach((row) => {
      problems.push({
        serviceId,
        country: row.country,
        variantId: row.variantId,
        providerCost: row.providerCost,
        requestedPrice: row.sellingPrice,
        profit: row.profit,
        note: row.note,
      });
    });

    if (full) services[services.length - 1].variants = rows.slice(0, limit);
  }

  return res.json({
    pricing: {
      feeNaira: pricing.feeNaira,
      minProfitNaira: pricing.minProfitNaira,
      overCeilingMarkupPercent: pricing.overCeilingMarkupPercent,
    },
    tiers: Object.fromEntries(
      Object.keys(PRICE_TIERS).map((key) => [key, getTierConfig(key)]),
    ),
    blockedServices: Object.fromEntries(
      Object.entries(BLOCKED_SERVICES).map(([id, entry]) => [id, entry.reason]),
    ),
    services,
    problems: problems.slice(0, limit),
    problemCount: problems.length,
    auditedAt: new Date().toISOString(),
  });
});

app.get("/api/prices", async (req, res) => {
  const now = Date.now();
  const isFresh =
    pricesCache.payload !== null &&
    now - pricesCache.fetchedAt < PRICES_CACHE_TTL_MS;

  // The catalogue carries the provider's COST. The price we charge comes from
  // server/pricing.js and is attached to each variant here, so the Buy page
  // shows exactly what the purchase route will charge. The cached payload is
  // never mutated, and this runs on every response so a pricing-config change
  // takes effect without refetching the upstream catalogue.
  //
  // SIZE MATTERS HERE. The upstream catalogue is ~10.7 MB uncompressed (170k
  // variants) and the Buy page could show nothing until all of it had arrived
  // and been JSON-parsed on the phone. Two things shrink it without changing
  // what the page can offer:
  //   - the provider's `rate`/`rateNN` hold-time fields are not read by the
  //     client catalogue (only `cost`, `count`, `price` and `variantId` are), so
  //     they are not forwarded;
  //   - variants with zero stock are dropped. The Buy page only asks whether a
  //     service exists for a country, and purchasing re-quotes from the server's
  //     cached copy, so an omitted out-of-stock variant cannot be bought by
  //     accident - and it was 112k of the 170k entries;
  //   - a service without a configured tier (or blocked by name) is left out
  //     entirely, so nothing is listed without a real selling price.
  //
  // Every variant carries `price`, `cost` and `profit`. A variant that cannot
  // be sold profitably keeps `price: null` and a `blocked` reason (with the real
  // cost) so the Buy page can say WHY, instead of showing a fake price.
  const withPrices = (payload) => {
    const pricing = getPricingConfig();
    const cards = Object.entries(SELLABLE_SERVICES);

    // A service an administrator switched off on the Numbers Inventory screen
    // must not be buyable, so it is priced as unavailable below. The lookup is
    // one small table read per request.
    const availability = getServiceAvailability();

    // country -> card -> variant -> priced entry. Cards borrow the catalogue
    // service that holds their variants ("gmail" -> "google"), and each card is
    // priced by ITS OWN tiers so two cards never show the same price by accident.
    const priced = Object.create(null);

    for (const [slug, services] of Object.entries(payload || {})) {
      if (!services || typeof services !== "object") continue;

      for (const [cardId, entry] of cards) {
        const catalogueService = entry.catalogueService || cardId;
        const variants = services[catalogueService];
        if (!variants || typeof variants !== "object") continue;

        for (const [variantId, info] of Object.entries(variants)) {
          if (!info || typeof info !== "object") continue;
          // No stock means nothing to offer; see the note above.
          if (!(Number(info.count) > 0)) continue;

          const quote = priceVariant(
            { cost: info.cost, serviceId: cardId, variantId, countrySlug: slug },
            pricing,
          );
          // Not sellable here (unpriced card, or cost too high). There is no
          // honest price to show, so no price is invented.
          if (!quote) continue;

          const sellable =
            quote.status !== "below-min-profit" &&
            availability.get(cardId) !== false;
          const bucket = (priced[slug] ||= Object.create(null));
          const card = (bucket[cardId] ||= Object.create(null));
          card[variantId] = {
            cost: info.cost,
            count: info.count,
            price: sellable ? quote.price : null,
            profit: sellable ? quote.profit : null,
            tier: quote.tierKey,
            blocked: sellable
              ? null
              : availability.get(cardId) === false
                ? "This service is currently switched off."
                : quote.note,
          };
        }
      }
    }

    // The catalogue service that holds a card's variants, so the purchase route
    // can look up the cost/variant that was charged.
    const catalogueServiceByCard = Object.fromEntries(
      cards.map(([cardId, entry]) => [cardId, entry.catalogueService || cardId]),
    );

    // The lowest price each card can actually be bought at, anywhere.
    const sold = Object.create(null);
    for (const bucket of Object.values(priced)) {
      for (const [cardId, variants] of Object.entries(bucket)) {
        if (availability.get(cardId) === false) continue;
        for (const variant of Object.values(variants)) {
          if (variant.blocked) continue;
          const current = sold[cardId];
          if (!current || variant.price < current.price) {
            sold[cardId] = {
              price: variant.price,
              tier: variant.tier,
              tierLabel: getTierConfig(variant.tier)?.label ?? null,
            };
          }
        }
      }
    }

    for (const cardId of Object.keys(sold)) {
      sold[cardId].catalogueService = catalogueServiceByCard[cardId];
    }

    return { countries: priced, sold, catalogueServiceByCard };
  };

  // Services the Buy page can show a reason for. It is one small object, so it
  // is sent with the catalogue instead of being guessed in the browser.
  const serviceStatus = () => {
    const status = Object.create(null);
    for (const serviceId of Object.keys(BLOCKED_SERVICES)) {
      status[serviceId] = {
        sellable: false,
        reason: BLOCKED_SERVICES[serviceId].reason,
      };
    }
    for (const [serviceId, entry] of Object.entries(SELLABLE_SERVICES)) {
      const tiers = getCardTiers(serviceId).map((key) => getTierConfig(key));
      const from = tiers.reduce(
        (low, tier) => (tier?.min != null && tier.min < low ? tier.min : low),
        Number.MAX_SAFE_INTEGER,
      );
      const to = tiers.reduce(
        (high, tier) => (tier?.max != null && tier.max > high ? tier.max : high),
        0,
      );
      status[serviceId] = {
        sellable: true,
        tier: entry.tier,
        label: entry.displayName,
        providerService: entry.provider,
        catalogueService: resolveCatalogueService(serviceId),
        priceFrom: from === Number.MAX_SAFE_INTEGER ? null : from,
        priceTo: to || null,
        // The distinct tiers this card's variants are sold at. One entry means
        // every variant is the same product (Telegram today), so the Buy page
        // must not label them as different products.
        variantTiers: getCardTiers(serviceId),
        variants: entry.variants || null,
      };
    }
    return status;
  };

  const respond = (payload, maxAge) => {
    const { countries, sold, catalogueServiceByCard } = withPrices(payload);
    res.set("Cache-Control", `private, max-age=${maxAge}`);
    return res.json({
      countries,
      sold,
      catalogueServiceByCard,
      serviceStatus: serviceStatus(),
      pricedAt: Date.now(),
    });
  };

  if (isFresh) {
    // `private` keeps the priced copy out of any shared cache, `max-age` lets
    // the browser reuse it for the same window the server considers it fresh,
    // so coming back to the Buy page inside that window costs no download and
    // no JSON.parse at all. A stale entry is served by the server below, so
    // `must-revalidate` is left off deliberately.
    return respond(pricesCache.payload, 600);
  }

  // STALE, BUT PRESENT. The previous version fell through to `await loadPrices()`
  // here, so every request after the 10-minute window blocked on a full upstream
  // refetch (~10s, and up to 180s when the upstream is slow). The browser's own
  // timeout fired first and it aborted the request, which is why the Buy page sat
  // on the loading skeleton forever.
  //
  // Serve the copy we already have immediately and refresh in the BACKGROUND.
  // Prices and stock drift slowly, so a minutes-old catalogue is far better than
  // a page that never loads; the response is stale only by our own TTL, not by
  // the upstream's.
  if (pricesCache.payload !== null) {
    // Kick off the refresh without awaiting it. loadPrices() collapses
    // concurrent callers, so this schedules at most one upstream fetch.
    if (pricesCache.inflight === null) {
      loadPrices().catch(() => {
        // The stale copy stays in use; the error is already recorded in
        // pricesCache.lastError and surfaced by /api/prices/status.
      });
    }
    return respond(pricesCache.payload, 60);
  }

  try {
    // Collapse concurrent misses into ONE upstream request: several users (or
    // the same user reloading) must not each trigger a 100-second fetch.
    const payload = await loadPrices();
    return respond(payload, 600);
  } catch (error) {
    // A stale copy beats no catalogue at all while the upstream is down.
    if (pricesCache.payload !== null) {
      return respond(pricesCache.payload, 60);
    }
    const timedOut = error?.name === "AbortError";
    return fail(
      res,
      502,
      timedOut ? "PRICES_UPSTREAM_TIMEOUT" : "PRICES_UNREACHABLE",
      timedOut
        ? "The catalogue service took too long to respond."
        : "Could not reach the catalogue service.",
    );
  }
});

async function proxySmsAction(action, req, res) {
  res.set({
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    Pragma: "no-cache",
    Expires: "0",
  });

  const route = ROUTES[`/api/sms/${action}`];
  if (!route) {
    return fail(res, 404, "NOT_FOUND", "Unknown SMS endpoint.");
  }

  if (action === "number" && req.method !== "POST") {
    return fail(
      res,
      405,
      "METHOD_NOT_ALLOWED",
      "Number purchases must use POST.",
    );
  }

  if (!API_KEY) {
    return fail(
      res,
      503,
      "PROVIDER_NOT_CONFIGURED",
      "Add YANKEE_VERIFY_API_KEY to configure SMS purchases.",
    );
  }

  try {
    const params = route.params(req.method === "POST" ? req.body : req.query);
    let text = "";

    if (route.action === "getBalance") {
      text = String(await getYankeeBalance());
    } else if (route.action === "getNumbersStatus") {
      const payload = await getYankeeNumbersStatus(params.country);
      return res.json(payload);
    } else if (route.action === "getNumber") {
      const payload = await requestYankeeNumber(
        params.service,
        params.country,
        params.maxPrice,
      );
      return res
        .type("text/plain")
        .send(`ACCESS_NUMBER:${payload.activationId}:${payload.phone}`);
    } else if (route.action === "getStatus") {
      const payload = await getYankeeActivationStatus(params.id);
      text =
        payload.status === "WAITING"
          ? "STATUS_WAIT_CODE"
          : payload.status === "CODE_RECEIVED"
            ? `STATUS_OK:${payload.code}`
            : "STATUS_CANCEL";
    } else if (route.action === "setStatus") {
      text = await setYankeeActivationStatus(params.id, params.status);
    }

    return res.type("text/plain").send(text);
  } catch (error) {
    const timedOut = error?.name === "TimeoutError";
    if (process.env.NODE_ENV !== "production") {
      console.error(
        "[panda-server] provider request failed",
        JSON.stringify({
          action: route.action,
          name: error?.name || "Error",
          message: error?.message || "",
          code: error?.cause?.code || null,
          causeName: error?.cause?.name || null,
          causeMessage: error?.cause?.message || null,
        }),
      );
    }
    return fail(
      res,
      timedOut ? 504 : 502,
      timedOut ? "PROVIDER_TIMEOUT" : "PROVIDER_UNREACHABLE",
      timedOut
        ? "The verification provider timed out. Please try again."
        : "Could not connect to the verification provider. Please try again.",
    );
  }
}

// SMS provider proxy. Registered BEFORE the app's own /api/sms routes below,
// because Express matches in registration order: the app's
// `app.get("/api/sms/:action")` handler is a wildcard that would otherwise
// swallow every SMS path - including /api/sms/health - and answer with its own
// "Unknown SMS endpoint" 404 before this router was ever reached.
//
// Two routers back the same paths on purpose:
//   smsRouter  - reads process.env at request time and falls back to the
//                default provider URL, so it works even when the .env is
//                loaded after this module (see server/smsRouter.js).
//   smsProxy   - kept as the fallback for paths smsRouter does not define.
app.use("/api/sms", smsRouter);
app.use("/api/sms", smsProxyRouter);

// The app's own, richer handlers (they debit the wallet and record the
// activation). Kept as the last SMS registration so they win for the paths
// they cover.
app.get("/api/sms/:action", (req, res) =>
  proxySmsAction(req.params.action, req, res),
);
app.post("/api/sms/number", (req, res) => proxySmsAction("number", req, res));

// Unknown /api routes must answer with JSON. Express's built-in 404 sends an
// HTML page, which the browser cannot parse as JSON - that surfaces as
// "Unexpected end of JSON input" on a phone.
app.use("/api", (req, res) =>
  fail(res, 404, "NOT_FOUND", "That endpoint does not exist."),
);

// Express's default error handler answers with an HTML page. A malformed or
// oversized body would then reach the browser as HTML, and the client's
// response.json() would fail with "Unexpected end of JSON input" instead of
// showing the real reason. Always answer with JSON.
app.use((error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  const isBodyTooLarge = error?.type === "entity.too.large";
  const isBodyError = isBodyTooLarge || error?.type === "entity.parse.failed";

  if (isBodyError) {
    return fail(
      res,
      isBodyTooLarge ? 413 : 400,
      "INVALID_REQUEST",
      isBodyTooLarge
        ? "The request body is too large."
        : "The request body could not be read as JSON.",
    );
  }

  if (process.env.NODE_ENV !== "production") {
    console.error("[panda-server] unhandled error", error);
  }

  return fail(
    res,
    500,
    "SERVER_ERROR",
    "Something went wrong on our end. Please try again.",
  );
});

// Warm the catalogue cache as soon as the process starts. Without this the
// first buyer pays the full ~50s upstream fetch; with it, the data is usually
// already in memory by the time anyone opens the Buy page.
function warmPricesCache() {
  loadPrices()
    .then((payload) => {
      const countries =
        payload && typeof payload === "object"
          ? Object.keys(payload).length
          : 0;
      // Inventory rows show a country NAME, so build the label table as soon as
      // the catalogue is in memory instead of on the first admin request.
      refreshCountryLabels();
      console.log(
        `[panda-server] price catalogue cached (${countries} countries)`,
      );
    })
    .catch((error) => {
      console.warn(
        "[panda-server] price catalogue warm-up failed:",
        error?.code || error?.message || error,
      );
    });
}

app.listen(PORT, "0.0.0.0", () => {
  console.log(`[panda-server] listening on http://localhost:${PORT}`);
  warmPricesCache();
  console.log(
    `[panda-server] also reachable on the LAN - use the Vite URL printed by ` +
      `the dev server (http://<your-lan-ip>:5173) to test on a phone.`,
  );
  console.log("[panda-server] authentication and SMS routes are active");

  // Where accounts are actually stored. A production login that "worked on the
  // laptop" almost always means the browser is talking to a DIFFERENT database
  // than the one the account was created in, so print the resolved path and the
  // account count at every start (no email addresses, no password hashes).
  // On Render, unless DATA_DIR points at a mounted disk (e.g. /var/data), this
  // path lives in the container's ephemeral filesystem and is emptied on every
  // deploy/restart - see DATA_DIR in the deployment notes.
  {
    let accountCount = "unknown";
    try {
      accountCount = db.prepare("SELECT COUNT(*) AS c FROM users").get()?.c ?? 0;
    } catch {
      // Leave "unknown": the database itself failed to open, which /api/health
      // reports as dbOk:false.
    }
    console.log(
      `[panda-server] database: ${DATABASE_PATH} (${accountCount} accounts, ${
        process.env.DATA_DIR
          ? "persistent DATA_DIR"
          : "no DATA_DIR - ephemeral on Render"
      })`,
    );
  }

  // Fail loudly at startup when the provider key is missing. Without this the
  // server looks healthy while every /api/sms request answers 503, and the UI
  // reports it as "temporarily unavailable" - which sends people into a retry
  // loop for a problem only a key can fix.
  if (!API_KEY) {
    console.warn(
      "[panda-server] YANKEE_API_KEY is NOT set - number purchases and SMS " +
        "verification are disabled. Add it to .env.server and restart. " +
        "Check GET /api/sms/health (keyConfigured) to confirm.",
    );
  }

  // The browser origins allowed to call this API. A frontend on a host that is
  // not listed here gets 403 ORIGIN_NOT_ALLOWED for every request, which looks
  // exactly like "login is broken in production". Printing the effective list
  // (public information, no secret) makes that visible in the Render log.
  console.log(
    `[panda-server] allowed frontend origins: ${ALLOWED_ORIGINS.join(", ")}`,
  );
});
