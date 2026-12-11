/**
 * My Purchases - /my-purchases
 *
 * The ONE place every purchase a buyer makes is listed, whatever family it
 * belongs to:
 *
 *   Numbers        OTP verification numbers    GET /api/numbers
 *   Accounts       Yankee Verify account logs  GET /api/marketplace/orders?kind=account
 *   Telegram       Telegram accounts/wholesale GET /api/marketplace/orders?kind=telegram
 *   Other Products locally stocked products    GET /api/marketplace/my-purchases
 *
 * The backend records are NEVER merged: each row keeps its own reference, its
 * own id and its own family, and every action calls the endpoint that belongs to
 * that family (see purchases.js). Access details are only fetched on demand:
 *
 *   provider orders   delivered credentials come back with the owner-scoped
 *                     order list (server checks user_id)
 *   local purchases   GET /api/marketplace/my-purchases/:id/access (ownership
 *                     checked, decrypted server-side, 404 for someone else's)
 *   numbers           POST /api/numbers/:id/verify (code polled for the owner)
 *
 * Decrypted text only lives in this component's state - never in localStorage.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FiAlertCircle,
  FiCheckCircle,
  FiChevronDown,
  FiCopy,
  FiEye,
  FiEyeOff,
  FiKey,
  FiLoader,
  FiLock,
  FiMessageSquare,
  FiRefreshCw,
  FiSearch,
  FiShoppingBag,
} from "react-icons/fi";
import { Link, useSearchParams } from "react-router-dom";
import { useRevealToggle } from "../../hooks/useRevealToggle";
import {
  fetchMyNumbers,
  requestVerificationCode,
} from "../../services/numbersApi";
import {
  fetchMyMarketOrders,
  fetchMyMarketplacePurchases,
  revealMarketplacePurchaseAccess,
  refreshMarketOrder,
} from "../../services/apiClient";
import { getActivations, recordCode } from "../../wallet/activationStore";
import { formatMoney, formatWhen } from "./shared";
import {
  PURCHASE_TABS,
  PURCHASE_TYPES,
  matchesTab,
  sortPurchases,
  toNumberPurchase,
  toOrderPurchase,
  toProductPurchase,
} from "./purchases";
import { AppLogo } from "./AppLogo";
import "../../CSS/dashboard/pages/UserActiveLogs.css";
import "../../CSS/dashboard/pages/MyPurchases.css";

const TAB_IDS = new Set(PURCHASE_TABS.map((tab) => tab.id));

/* ------------------------------------------------------------------ helpers */

function statusTone(status) {
  if (status === "completed") return "is-ok";
  if (status === "failed" || status === "cancelled") return "is-bad";
  if (status === "refunded") return "is-muted";
  return "is-wait";
}

function CopyChip({ label, value }) {
  const [copied, setCopied] = useState(false);
  if (!value) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(String(value));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked - the value is visible for a manual copy.
    }
  };
  return (
    <div className="mp-credential">
      <small>{label}</small>
      <div>
        <code>{String(value)}</code>
        <button type="button" className="al-ghost-button" onClick={copy}>
          {copied ? <FiCheckCircle /> : <FiCopy />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------- credential panels */

function DeliveryDetails({ items }) {
  const reveal = useRevealToggle(false);
  if (!Array.isArray(items) || items.length === 0) {
    return (
      <p className="mp-note">
        <FiLoader className="al-spin" /> The provider has not delivered the
        account details yet. Use “Check for delivery” to look again - you are
        not charged twice.
      </p>
    );
  }
  return (
    <div className="al-access-panel">
      <div className="al-access-head">
        <span className="al-access-icon">
          <FiLock />
        </span>
        <div>
          <strong>Delivered account details</strong>
          <small>
            Only you can see these. Copy them now and keep them safe.
          </small>
        </div>
        <button
          type="button"
          className="al-ghost-button"
          onClick={reveal.toggle}
        >
          {reveal.visible ? <FiEyeOff /> : <FiEye />}{" "}
          {reveal.visible ? "Hide" : "Show"}
        </button>
      </div>
      {items.map((entry, index) => (
        <div className="al-delivery-block" key={entry.account || index}>
          {reveal.visible ? (
            <>
              <CopyChip label={`Account ${index + 1}`} value={entry.account} />
              <CopyChip label="Username / Email" value={entry.username} />
              <CopyChip label="Password" value={entry.password} />
              {entry.extra ? (
                <CopyChip label="Other information" value={entry.extra} />
              ) : null}
            </>
          ) : (
            <p className="mp-masked">
              <FiEyeOff /> Account {index + 1} details are hidden. Press Show.
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

function LocalAccessDetails({ purchaseId }) {
  const [state, setState] = useState({
    status: "idle",
    details: "",
    error: "",
  });
  const reveal = useRevealToggle(false);
  const [copied, setCopied] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setState({ status: "loading", details: "", error: "" });
    try {
      const payload = await revealMarketplacePurchaseAccess(purchaseId);
      if (!mountedRef.current) return;
      setState({
        status: "ready",
        details: String(payload?.accessDetails || ""),
        error: "",
      });
      reveal.show();
    } catch (error) {
      if (!mountedRef.current) return;
      setState({
        status: "error",
        details: "",
        error:
          error?.message ||
          "Your access details could not be opened. Contact support with your reference.",
      });
    }
  }, [purchaseId]);

  const copy = async () => {
    if (!state.details) return;
    try {
      await navigator.clipboard.writeText(state.details);
      setCopied(true);
      setTimeout(() => mountedRef.current && setCopied(false), 1600);
    } catch {
      // Clipboard blocked - the text is visible for a manual copy.
    }
  };

  return (
    <div className="al-access-panel">
      <div className="al-access-head">
        <span className="al-access-icon">
          <FiLock />
        </span>
        <div>
          <strong>Access details</strong>
          <small>Encrypted at rest. Only you can open these.</small>
        </div>
      </div>
      {state.status === "idle" ? (
        <button type="button" className="al-primary-button" onClick={load}>
          <FiKey /> Reveal access details
        </button>
      ) : state.status === "loading" ? (
        <div className="al-access-loading">
          <FiLoader className="al-spin" /> Verifying your purchase…
        </div>
      ) : state.status === "error" ? (
        <div className="al-access-error" role="alert">
          <FiAlertCircle />
          <span>{state.error}</span>
          <button type="button" className="al-ghost-button" onClick={load}>
            Try again
          </button>
        </div>
      ) : (
        <>
          <div className="al-access-body">
            <pre className={reveal.visible ? "" : "is-masked"}>
              {reveal.visible
                ? state.details
                : state.details.replace(/[^\n]/g, "•")}
            </pre>
          </div>
          <div className="al-access-actions">
            <button
              type="button"
              className="al-ghost-button"
              onClick={reveal.toggle}
              aria-pressed={reveal.visible}
            >
              {reveal.visible ? <FiEyeOff /> : <FiEye />}
              {reveal.visible ? "Hide" : "Show"}
            </button>
            <button type="button" className="al-ghost-button" onClick={copy}>
              <FiCopy /> {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The delivered OTP code and number details. The code is asked from the server
 * for THIS owned number only; a number that already carries a code shows it at
 * once. Expiry is the provider's real 20-minute hold window, labelled as an
 * estimate when the provider has not closed the number itself.
 */
const HOLD_WINDOW_MS = 20 * 60 * 1000;

function NumberDetails({ item, onCode }) {
  const details = item.details || {};
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const code = details.code;
  const receivedLabel = details.receivedAt
    ? formatWhen(details.receivedAt)
    : "";

  const createdAt = details.createdIso
    ? new Date(details.createdIso).getTime()
    : null;
  const closed = ["COMPLETED", "CANCELLED", "EXPIRED", "CLOSED"].includes(
    String(item.status || "").toUpperCase(),
  );
  const expiresAt = createdAt ? createdAt + HOLD_WINDOW_MS : null;
  const remaining =
    !closed && expiresAt
      ? Math.max(0, Math.round((expiresAt - Date.now()) / 60000))
      : null;

  const check = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await requestVerificationCode(item.id);
      if (result?.code) {
        recordCode(
          item.id,
          result.code,
          result.receivedAt ? new Date(result.receivedAt) : new Date(),
        );
        onCode(
          item.id,
          result.code,
          result.receivedAt || new Date().toISOString(),
        );
      } else {
        setError(
          "No new message yet. Keep this open and check again in a moment.",
        );
      }
    } catch (requestError) {
      setError(
        requestError?.message || "The code could not be checked right now.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mp-number-details">
      <dl className="mp-detail-grid">
        <div>
          <dt>Phone number</dt>
          <dd>{details.number || "—"}</dd>
        </div>
        <div>
          <dt>Service</dt>
          <dd>{details.service || item.name}</dd>
        </div>
        <div>
          <dt>Country</dt>
          <dd>
            {[details.countryName, details.countryCode?.toUpperCase()]
              .filter(Boolean)
              .join(" · ") || "—"}
          </dd>
        </div>
        <div>
          <dt>Validity</dt>
          <dd>
            {remaining !== null
              ? `About ${remaining} minute${remaining === 1 ? "" : "s"} left`
              : details.receivedAt
                ? `Delivered ${receivedLabel}`
                : "Window closed"}
          </dd>
        </div>
      </dl>

      {code ? (
        <div className="mp-otp-box" aria-live="polite">
          <span>
            <FiMessageSquare /> OTP code received
          </span>
          <strong>{code}</strong>
          {receivedLabel ? <small>{receivedLabel}</small> : null}
        </div>
      ) : (
        <div className="mp-otp-box is-waiting">
          <span>
            <FiMessageSquare /> Waiting for the OTP code
          </span>
          <p>
            Use the number in the service you are signing up for, then check for
            the code. Nothing is charged again.
          </p>
        </div>
      )}

      {error ? (
        <p className="mp-note is-error" role="alert">
          <FiAlertCircle /> {error}
        </p>
      ) : null}

      {!code && !closed ? (
        <button
          type="button"
          className="al-primary-button"
          onClick={check}
          disabled={busy}
        >
          <FiRefreshCw className={busy ? "al-spin" : ""} />
          {busy ? "Checking…" : "Check for OTP code"}
        </button>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------------------- page */

function initialTab(value) {
  return TAB_IDS.has(value) ? value : "all";
}

function MyPurchases() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = initialTab(searchParams.get("tab") || "all");
  const focusNumber = searchParams.get("number") || "";

  const [numbers, setNumbers] = useState([]);
  const [orders, setOrders] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [openKey, setOpenKey] = useState(() =>
    focusNumber ? `number:${focusNumber}` : "",
  );
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async (signal) => {
    setLoading(true);
    // All three families in parallel; one failing source must not blank the
    // others, so each is handled separately.
    const [numbersResult, ordersResult, productsResult] =
      await Promise.allSettled([
        fetchMyNumbers({ signal }),
        fetchMyMarketOrders({ limit: 200, signal }),
        fetchMyMarketplacePurchases({ limit: 200, signal }),
      ]);
    if (signal?.aborted) return;

    const numbersRows =
      numbersResult.status === "fulfilled" ? numbersResult.value : [];
    const ordersRows =
      ordersResult.status === "fulfilled" &&
      Array.isArray(ordersResult.value?.items)
        ? ordersResult.value.items
        : [];
    const productsRows =
      productsResult.status === "fulfilled" &&
      Array.isArray(productsResult.value?.items)
        ? productsResult.value.items
        : [];

    // Numbers bought on THIS device that the server list has not returned yet are
    // still owned purchases - show them rather than hide them.
    const serverIds = new Set((numbersRows || []).map((row) => row.id));
    const localOnly = getActivations()
      .filter((entry) => entry.id && !serverIds.has(entry.id))
      .map((entry) => ({
        id: entry.id,
        number: entry.number || entry.phone,
        service: entry.service,
        serviceId: entry.service,
        countryName: entry.countryName || entry.country,
        countryCode: entry.countryCode,
        price: entry.price,
        priceValue: typeof entry.price === "number" ? entry.price : undefined,
        orderId: entry.orderId,
        status: entry.status,
        code: entry.code,
        receivedAt: entry.receivedAt,
        createdAt: entry.createdAt
          ? new Date(entry.createdAt).toISOString()
          : null,
        dateStr: entry.dateStr,
      }));

    setNumbers([...(numbersRows || []), ...localOnly]);
    setOrders(ordersRows);
    setProducts(productsRows);

    const failures = [numbersResult, ordersResult, productsResult]
      .filter((result) => result.status === "rejected")
      .map((result) => result.reason)
      .filter((reason) => reason && reason.name !== "AbortError");
    setError(
      failures.length === 3
        ? failures[0]?.message || "Your purchases could not be loaded."
        : "",
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load, reloadKey]);

  // Buying a number opens it directly (?tab=numbers&number=<id>), then the
  // parameter is dropped so a refresh returns to the normal list.
  useEffect(() => {
    if (!focusNumber) return;
    if (searchParams.get("number")) {
      const next = new URLSearchParams(searchParams);
      next.delete("number");
      setSearchParams(next, { replace: true });
    }
  }, [focusNumber, searchParams, setSearchParams]);

  const items = useMemo(() => {
    const all = [
      ...numbers.map(toNumberPurchase),
      ...orders.map(toOrderPurchase),
      ...products.map(toProductPurchase),
    ];
    return sortPurchases(all);
  }, [numbers, orders, products]);

  const counts = useMemo(() => {
    const map = {
      all: items.length,
      numbers: 0,
      accounts: 0,
      telegram: 0,
      other: 0,
    };
    items.forEach((item) => {
      const key =
        item.type === PURCHASE_TYPES.NUMBER
          ? "numbers"
          : item.type === PURCHASE_TYPES.TELEGRAM
            ? "telegram"
            : item.type === PURCHASE_TYPES.ACCOUNT
              ? "accounts"
              : "other";
      map[key] += 1;
    });
    return map;
  }, [items]);

  const query = search.trim().toLowerCase();
  const visible = items.filter((item) => {
    if (!matchesTab(item, tab)) return false;
    if (!query) return true;
    return `${item.name} ${item.reference} ${item.statusLabel} ${item.categoryLabel || ""}`
      .toLowerCase()
      .includes(query);
  });

  const spend = items
    .filter((item) => item.status !== "refunded")
    .reduce((sum, item) => sum + Number(item.amount || 0), 0);

  const selectTab = (id) => {
    const next = new URLSearchParams(searchParams);
    if (id === "all") next.delete("tab");
    else next.set("tab", id);
    setSearchParams(next, { replace: true });
  };

  const handleNumberCode = (numberId, code, receivedAt) => {
    setNumbers((current) =>
      current.map((row) =>
        row.id === numberId
          ? {
              ...row,
              code,
              receivedAt,
              status: "CODE_RECEIVED",
              codeReceived: true,
            }
          : row,
      ),
    );
  };

  const handleOrderRefreshed = (order) => {
    setOrders((current) =>
      current.map((row) => (row.id === order.id ? { ...row, ...order } : row)),
    );
  };

  return (
    <section className="user-activelogs-page mp-page">
      <header className="al-purchases-hero">
        <div>
          <span className="al-hero-eyebrow">
            <FiShoppingBag /> MY PURCHASES
          </span>
          <h1>Everything you have bought</h1>
          <p>
            OTP numbers, digital accounts, Telegram accounts and every other
            product - with your references, amounts, status and delivered
            details.
          </p>
        </div>
        <div className="al-purchases-stats">
          <div>
            <small>Total purchases</small>
            <strong>{counts.all}</strong>
          </div>
          <div>
            <small>Amount paid</small>
            <strong>{formatMoney(spend)}</strong>
          </div>
        </div>
      </header>

      <nav className="mp-tabs" aria-label="Purchase categories">
        {PURCHASE_TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className={`mp-tab${tab === entry.id ? " is-active" : ""}`}
            aria-pressed={tab === entry.id}
            onClick={() => selectTab(entry.id)}
          >
            {entry.label}
            <span>{counts[entry.id] || 0}</span>
          </button>
        ))}
      </nav>

      <div className="al-purchases-toolbar">
        <label className="al-purchases-search">
          <FiSearch />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by product name or reference"
            aria-label="Search your purchases"
          />
        </label>
        <button
          type="button"
          className="al-ghost-button"
          onClick={() => setReloadKey((value) => value + 1)}
          disabled={loading}
        >
          <FiRefreshCw className={loading ? "al-spin" : ""} /> Refresh
        </button>
        <Link to="/active-logs" className="al-primary-button">
          Buy more
        </Link>
      </div>

      {error ? (
        <div className="al-state is-error" role="alert">
          <FiAlertCircle />
          <h3>Could not load your purchases</h3>
          <p>{error}</p>
          <button
            type="button"
            className="al-primary-button"
            onClick={() => setReloadKey((value) => value + 1)}
          >
            Try again
          </button>
        </div>
      ) : loading && items.length === 0 ? (
        <div className="al-state">
          <FiLoader className="al-spin" />
          <p>Loading your purchases…</p>
        </div>
      ) : visible.length === 0 ? (
        <div className="al-state">
          <FiShoppingBag />
          <h3>
            {items.length === 0
              ? "No purchases yet"
              : "Nothing in this category"}
          </h3>
          <p>
            {items.length === 0
              ? "Numbers and accounts you buy from Panda Numbers will appear here."
              : "Try another tab or a different search term."}
          </p>
          <Link to="/active-logs" className="al-primary-button">
            Browse the marketplace
          </Link>
        </div>
      ) : (
        <div className="al-purchase-list">
          {visible.map((item, index) => {
            const open = openKey === item.key;
            return (
              <article
                key={item.key}
                className={`al-purchase-card mp-card${open ? " is-open" : ""}`}
                style={{ "--row-index": index }}
              >
                <div className="al-purchase-main">
                  <div className="al-purchase-thumb">
                    <AppLogo
                      category={item.logoKey || "other"}
                      size={40}
                      title={item.name}
                    />
                  </div>
                  <div className="al-purchase-info">
                    <span className="al-purchase-cat">
                      {item.categoryLabel ||
                        (item.type === PURCHASE_TYPES.NUMBER
                          ? "OTP number"
                          : "Other product")}
                    </span>
                    <h3>{item.name}</h3>
                    <div className="al-purchase-meta">
                      <span>
                        Ref <code>{item.reference}</code>
                      </span>
                      <span>
                        {formatWhen(item.createdAt) || item.dateLabel}
                      </span>
                      {item.quantity > 1 ? (
                        <span>Qty {item.quantity}</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="al-purchase-side">
                    <strong>{formatMoney(item.amount)}</strong>
                    <span className={`mp-status ${statusTone(item.status)}`}>
                      {item.status === "completed" ? <FiCheckCircle /> : null}
                      {item.statusLabel}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="al-purchase-toggle"
                    aria-expanded={open}
                    aria-label={open ? "Hide details" : "Show details"}
                    onClick={() => setOpenKey(open ? "" : item.key)}
                  >
                    <FiChevronDown />
                  </button>
                </div>

                {open ? (
                  <div className="mp-details">
                    {item.type === PURCHASE_TYPES.NUMBER ? (
                      <NumberDetails item={item} onCode={handleNumberCode} />
                    ) : item.type === PURCHASE_TYPES.PRODUCT ? (
                      <LocalAccessDetails purchaseId={item.id} />
                    ) : (
                      <ProviderOrderDetails
                        item={item}
                        onRefreshed={handleOrderRefreshed}
                      />
                    )}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ProviderOrderDetails({ item, onRefreshed }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const canRefresh =
    item.status !== "completed" && item.status !== "refunded" && !item.refunded;

  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await refreshMarketOrder(item.id);
      if (!mountedRef.current) return;
      if (result?.order) onRefreshed(result.order);
    } catch (refreshError) {
      if (mountedRef.current) {
        setError(
          refreshError?.message ||
            "The order status could not be refreshed. Please try again.",
        );
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <div className="al-order-details">
      <dl className="mp-detail-grid">
        <div>
          <dt>Product</dt>
          <dd>{item.raw?.productGroup || item.categoryLabel || "—"}</dd>
        </div>
        <div>
          <dt>Quantity</dt>
          <dd>{item.quantity}</dd>
        </div>
        <div>
          <dt>Unit price</dt>
          <dd>{formatMoney(item.unitPrice)}</dd>
        </div>
        <div>
          <dt>Transaction status</dt>
          <dd>{item.statusLabel}</dd>
        </div>
      </dl>

      {item.failureMessage ? (
        <p className="mp-note is-error">
          <FiAlertCircle /> {item.failureMessage}
          {item.refunded ? " Your wallet was refunded." : ""}
        </p>
      ) : null}

      {item.status === "completed" ? (
        <DeliveryDetails items={item.delivery} />
      ) : (
        <p className="mp-note">
          <FiLoader /> The provider is still preparing this order. Checking
          again never charges you again.
        </p>
      )}

      {error ? (
        <p className="mp-note is-error" role="alert">
          <FiAlertCircle /> {error}
        </p>
      ) : null}

      {canRefresh ? (
        <button
          type="button"
          className="al-ghost-button"
          onClick={refresh}
          disabled={busy}
        >
          <FiRefreshCw className={busy ? "al-spin" : ""} />
          {busy ? "Checking…" : "Check for delivery"}
        </button>
      ) : null}
    </div>
  );
}

export default MyPurchases;
