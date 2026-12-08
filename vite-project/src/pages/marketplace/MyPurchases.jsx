/**
 * My Purchases - /my-purchases
 *
 * Every product this buyer has bought, with the purchase reference, amount and
 * delivery status. Access details are NOT in the list response: they are fetched
 * one purchase at a time from
 *   GET /api/marketplace/my-purchases/:id/access
 * which checks ownership on the server and decrypts the unit there. A purchase
 * belonging to someone else answers 404, so this page cannot be used to probe.
 *
 * The decrypted text only ever lives in this component's state - it is never
 * written to localStorage, a URL or a console log.
 */
import { useCallback, useEffect, useRef, useState } from "react";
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
  FiRefreshCw,
  FiSearch,
  FiShoppingBag,
} from "react-icons/fi";
import { Link } from "react-router-dom";
import { useRevealToggle } from "../../hooks/useRevealToggle";
import {
  fetchMyMarketplacePurchases,
  revealMarketplacePurchaseAccess,
} from "../../services/apiClient";
import {
  categoryLabel,
  CATEGORY_FALLBACK,
  formatMoney,
  formatWhen,
} from "./shared";
import { AppLogo } from "./AppLogo";
import "../../CSS/dashboard/pages/UserActiveLogs.css";

function AccessPanel({ purchase }) {
  const [state, setState] = useState({
    status: "idle",
    details: "",
    error: "",
  });
  // Closing on navigation is what stops decrypted access details from staying
  // on screen after the buyer moves to another page.
  const reveal = useRevealToggle(false);
  const revealed = reveal.visible;
  const [copied, setCopied] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadDetails = useCallback(async () => {
    setState({ status: "loading", details: "", error: "" });
    try {
      const payload = await revealMarketplacePurchaseAccess(purchase.id);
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
  }, [purchase.id]);

  const copyDetails = async () => {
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
          <small>
            Encrypted at rest. Only you can open these, and only for this
            purchase.
          </small>
        </div>
      </div>

      {state.status === "idle" ? (
        <button
          type="button"
          className="al-primary-button al-access-reveal"
          onClick={loadDetails}
        >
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
          <button
            type="button"
            className="al-ghost-button"
            onClick={loadDetails}
          >
            Try again
          </button>
        </div>
      ) : (
        <>
          <div className="al-access-body">
            <pre className={revealed ? "" : "is-masked"}>
              {revealed ? state.details : state.details.replace(/[^\n]/g, "•")}
            </pre>
          </div>
          <div className="al-access-actions">
            <button
              type="button"
              className="al-ghost-button"
              onClick={reveal.toggle}
              aria-pressed={revealed}
            >
              {revealed ? <FiEyeOff /> : <FiEye />}
              {revealed ? "Hide" : "Show"}
            </button>
            <button
              type="button"
              className="al-ghost-button"
              onClick={copyDetails}
              disabled={!revealed}
            >
              <FiCopy /> {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function MyPurchases() {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [categories] = useState(CATEGORY_FALLBACK);

  const load = useCallback(async (signal) => {
    setLoading(true);
    try {
      const payload = await fetchMyMarketplacePurchases({ limit: 200, signal });
      setItems(Array.isArray(payload?.items) ? payload.items : []);
      setTotal(Number(payload?.total) || 0);
      setError("");
    } catch (loadError) {
      if (loadError?.name === "AbortError") return;
      setError(loadError?.message || "Your purchases could not be loaded.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load, reloadKey]);

  const query = search.trim().toLowerCase();
  const visible = query
    ? items.filter((item) =>
        `${item.productName} ${item.reference} ${categoryLabel(
          categories,
          item.category,
        )}`
          .toLowerCase()
          .includes(query),
      )
    : items;

  const spend = items.reduce((sum, item) => sum + Number(item.amount || 0), 0);

  return (
    <section className="user-activelogs-page al-purchases-page">
      <header className="al-purchases-hero">
        <div>
          <span className="al-hero-eyebrow">
            <FiShoppingBag /> MY PURCHASES
          </span>
          <h1>Your Active Logs purchases</h1>
          <p>
            Every product you bought, its reference and its delivery status.
            Access details stay encrypted until you open them.
          </p>
        </div>
        <div className="al-purchases-stats">
          <div>
            <small>Total purchases</small>
            <strong>{total}</strong>
          </div>
          <div>
            <small>Amount spent</small>
            <strong>{formatMoney(spend)}</strong>
          </div>
        </div>
      </header>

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
          Browse marketplace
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
            {items.length === 0 ? "No purchases yet" : "No matching purchases"}
          </h3>
          <p>
            {items.length === 0
              ? "Products you buy from the marketplace will appear here with their access details."
              : "Try a different search term."}
          </p>
          {items.length === 0 ? (
            <Link to="/active-logs" className="al-primary-button">
              Browse the marketplace
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="al-purchase-list">
          {visible.map((purchase, index) => {
            const open = openId === purchase.id;
            return (
              <article
                key={purchase.id}
                className={`al-purchase-card${open ? " is-open" : ""}`}
                style={{ "--row-index": index }}
              >
                <div className="al-purchase-main">
                  <div className="al-purchase-thumb">
                    {purchase.imageUrl ? (
                      <img src={purchase.imageUrl} alt="" loading="lazy" />
                    ) : (
                      <AppLogo category={purchase.category} size={40} />
                    )}
                  </div>
                  <div className="al-purchase-info">
                    <span className="al-purchase-cat">
                      {categoryLabel(categories, purchase.category)}
                    </span>
                    <h3>{purchase.productName}</h3>
                    <div className="al-purchase-meta">
                      <span>
                        Ref <code>{purchase.reference}</code>
                      </span>
                      <span>{formatWhen(purchase.createdAt)}</span>
                    </div>
                  </div>
                  <div className="al-purchase-side">
                    <strong>{formatMoney(purchase.amount)}</strong>
                    <span className="al-delivery-tag">
                      <FiCheckCircle /> {purchase.deliveryStatus}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="al-purchase-toggle"
                    aria-expanded={open}
                    aria-label={
                      open ? "Hide access details" : "Show access details"
                    }
                    onClick={() => setOpenId(open ? "" : purchase.id)}
                  >
                    <FiChevronDown />
                  </button>
                </div>
                {open ? <AccessPanel purchase={purchase} /> : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default MyPurchases;
