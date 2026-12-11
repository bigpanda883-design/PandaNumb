/**
 * Active Logs marketplace - user-side helpers (no components).
 *
 * Kept separate from `shared.jsx` so React Fast Refresh works: that file holds
 * only components, this one holds constants and functions.
 *
 * A purchase NEVER completes on the client: `buyProduct` calls the server, which
 * re-reads the product, takes the price from the DATABASE, reserves one unit
 * atomically and debits the wallet. Nothing here decides a price or a stock level.
 */
import { purchaseMarketplaceProduct } from "../../services/apiClient";
import { setBalance } from "../../wallet/walletStore";

export const AVAILABILITY_META = {
  available: { label: "Available", tone: "is-available" },
  low_stock: { label: "Low stock", tone: "is-low" },
  out_of_stock: { label: "Out of stock", tone: "is-out" },
  disabled: { label: "Unavailable", tone: "is-disabled" },
};

export const CATEGORY_FALLBACK = [
  { id: "whatsapp", label: "WhatsApp" },
  { id: "telegram", label: "Telegram" },
  { id: "instagram", label: "Instagram" },
  { id: "facebook", label: "Facebook" },
  { id: "tiktok", label: "TikTok" },
  { id: "gmail", label: "Gmail" },
  { id: "other", label: "Other products" },
];

export function categoryLabel(categories, id) {
  const match = (categories || []).find((entry) => entry.id === id);
  return match ? match.label : String(id || "");
}

export function formatMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return `₦${number.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
}

export function formatWhen(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString("en-NG", {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

/**
 * One idempotency key per purchase ATTEMPT.
 *
 * The key is created before the request and reused if the user retries after a
 * network failure, so the server replays the original order instead of charging
 * twice. A brand new click on Purchase starts a brand new key.
 */
export function newIdempotencyKey() {
  if (typeof crypto !== "undefined" && crypto.randomUUID)
    return crypto.randomUUID();
  return `k-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Buy one unit.
 *
 * Returns `{ ok: true, purchase, balance }` only when the server confirmed a
 * real purchase. Any refusal is returned as `{ ok: false, code, message }` so
 * the caller can show the right next step - "insufficient funds" gets a Deposit
 * button, "out of stock" refreshes the catalogue - instead of a dead end.
 */
export async function buyProduct({ productId, idempotencyKey }) {
  try {
    const result = await purchaseMarketplaceProduct({
      productId,
      idempotencyKey,
    });
    if (typeof result?.balance === "number") {
      // The wallet went down by exactly what the server charged.
      setBalance(result.balance, "purchase");
    }
    return {
      ok: true,
      purchase: result?.purchase,
      balance: result?.balance,
      replayed: Boolean(result?.replayed),
    };
  } catch (error) {
    return {
      ok: false,
      status: error?.status || 0,
      code: error?.code || "REQUEST_FAILED",
      message:
        error?.message ||
        "The purchase could not be completed. Please try again.",
    };
  }
}

/**
 * Map a purchase failure to a heading, a tone and whether the fix is to deposit.
 */
export function describePurchaseFailure(failure) {
  const code = failure?.code || "";
  if (code === "INSUFFICIENT_FUNDS" || failure?.status === 402) {
    return {
      tone: "warning",
      title: "Wallet balance is too low",
      needsDeposit: true,
    };
  }
  if (code === "OUT_OF_STOCK" || code === "UNAVAILABLE") {
    return {
      tone: "warning",
      title: "This product is no longer available",
      needsDeposit: false,
    };
  }
  if (failure?.status === 401 || code === "UNAUTHORIZED") {
    return {
      tone: "error",
      title: "Please sign in again",
      needsDeposit: false,
    };
  }
  return {
    tone: "error",
    title: "Purchase not completed",
    needsDeposit: false,
  };
}
/* ---- Central "My Purchases" destination --------------------------------
 * Part 9 of the dashboard contract: Purchase History, My Purchases, Purchases,
 * View Purchases, Account/Telegram Purchase History all lead to ONE page. These
 * helpers keep every link and redirect in the app pointing at the same URL with
 * the matching category tab preselected - no second purchase-history page.
 */

export const MY_PURCHASES_PATH = "/my-purchases";

/** Deep link to My Purchases, optionally on a specific tab. */
export function myPurchasesLink(tab) {
  return tab && tab !== "all"
    ? `${MY_PURCHASES_PATH}?tab=${encodeURIComponent(tab)}`
    : MY_PURCHASES_PATH;
}

/** A router redirect target for legacy purchase-history URLs. */
export function myPurchasesRedirect(tab) {
  return { pathname: MY_PURCHASES_PATH, search: tab && tab !== "all" ? `?tab=${tab}` : "" };
}
