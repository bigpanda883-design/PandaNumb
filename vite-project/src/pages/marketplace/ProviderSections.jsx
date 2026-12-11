/**
 * Provider marketplace sections - Buy Account, Telegram, My Orders.
 *
 * These render INSIDE the existing Active Logs page and reuse its `.al-*`
 * design tokens (UserActiveLogs.css). Nothing here decides a price: the amount
 * shown is the provider price returned by the server, and the total is that
 * price multiplied by the quantity the buyer chose. The server re-reads the
 * provider price before charging, so a tampered total cannot succeed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FiAlertCircle,
  FiCheck,
  FiCheckCircle,
  FiChevronDown,
  FiCopy,
  FiEye,
  FiEyeOff,
  FiGrid,
  FiInfo,
  FiLoader,
  FiLock,
  FiMinus,
  FiPackage,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiShoppingBag,
  FiShoppingCart,
  FiX,
} from "react-icons/fi";
import { Link } from "react-router-dom";
import {
  fetchAccountOrder,
  fetchAccountServices,
  fetchMyMarketOrders,
  fetchTelegramCategories,
  purchaseAccount,
  purchaseTelegramProduct,
  refreshMarketOrder,
} from "../../services/apiClient";
import { setBalance } from "../../wallet/walletStore";
import { pushNotification } from "../../notifications/notificationStore";
import { formatMoney, formatWhen, newIdempotencyKey } from "./shared";
import { AppLogo } from "./AppLogo";

const PRODUCT_TONE = {
  number: "is-available",
  wholesale: "is-low",
  whatsapp: "is-available",
  other: "is-disabled",
};

function statusTone(status) {
  if (status === "completed") return "is-available";
  if (status === "processing" || status === "pending") return "is-low";
  if (status === "failed") return "is-out";
  return "is-disabled";
}

function descriptionText(service) {
  const text = String(service?.description || "").trim();
  return text || "No description was provided by the seller.";
}

/* ------------------------------------------------------------------ quantity */

function QuantityControl({ value, min = 1, max = 1, onChange, disabled }) {
  const clamp = (next) => Math.max(min, Math.min(max, next));
  return (
    <div className="al-qty" aria-label="Quantity">
      <button
        type="button"
        aria-label="Decrease quantity"
        onClick={() => onChange(clamp(value - 1))}
        disabled={disabled || value <= min}
      >
        <FiMinus />
      </button>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        aria-label="Quantity"
        disabled={disabled}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next)) onChange(clamp(Math.floor(next) || min));
        }}
      />
      <button
        type="button"
        aria-label="Increase quantity"
        onClick={() => onChange(clamp(value + 1))}
        disabled={disabled || value >= max}
      >
        <FiPlus />
      </button>
    </div>
  );
}

/* --------------------------------------------------------------- buy dialog */

/**
 * Confirmation step: shows the exact unit price, quantity and total BEFORE the
 * purchase. The total is unit price x quantity, both from the server.
 */
function BuyConfirm({ item, unitLabel, onCancel, onConfirm, buying, failure }) {
  const [quantity, setQuantity] = useState(item.min || 1);
  const total = Number(item.price) * quantity;

  return (
    <div className="al-confirm-overlay" role="dialog" aria-modal="true">
      <div className="al-confirm-card">
        <header className="al-confirm-head">
          <div>
            <small>{unitLabel}</small>
            <h3>{item.name || item.label}</h3>
          </div>
          <button
            type="button"
            className="al-failure-close"
            aria-label="Close"
            onClick={onCancel}
            disabled={buying}
          >
            <FiX />
          </button>
        </header>

        <div className="al-confirm-body">
          <div className="al-confirm-row">
            <span>Unit price</span>
            <strong>{formatMoney(item.price)}</strong>
          </div>
          <div className="al-confirm-row">
            <span>Quantity</span>
            <QuantityControl
              value={quantity}
              min={item.min || 1}
              max={Math.max(item.min || 1, item.max || 1)}
              onChange={setQuantity}
              disabled={buying}
            />
          </div>
          <div className="al-confirm-row is-total">
            <span>Total to pay</span>
            <strong>{formatMoney(total)}</strong>
          </div>
          <p className="al-confirm-note">
            <FiLock /> Paid from your Panda wallet. This is the provider's price
            - no extra markup is added.
          </p>

          {failure ? (
            <div
              className={`al-buy-failure ${failure.tone || "error"}`}
              role="alert"
            >
              <FiAlertCircle />
              <div>
                <strong>{failure.title}</strong>
                <p>{failure.message}</p>
              </div>
            </div>
          ) : null}
        </div>

        <footer className="al-confirm-actions">
          <button
            type="button"
            className="al-ghost-button"
            onClick={onCancel}
            disabled={buying}
          >
            Cancel
          </button>
          <button
            type="button"
            className="al-primary-button"
            onClick={() => onConfirm(quantity)}
            disabled={buying || item.availability === "out_of_stock"}
          >
            {buying ? (
              <>
                <FiLoader className="al-spin" /> Processing…
              </>
            ) : (
              <>
                <FiShoppingCart /> Pay {formatMoney(total)}
              </>
            )}
          </button>
        </footer>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- cards */

function AccountCard({ service, onBuy, balance }) {
  const [expanded, setExpanded] = useState(false);
  const soldOut =
    service.availability === "out_of_stock" || service.enabled === false;
  const lowBalance = typeof balance === "number" && balance < service.price;

  return (
    <article className={`al-product-card${soldOut ? " is-sold-out" : ""}`}>
      <div className="al-card-main">
        <div className="al-card-media">
          <AppLogo
            category={appLogoKey(service)}
            size={54}
            title={service.group}
          />
        </div>

        <div className="al-card-info">
          <div className="al-card-eyebrow">
            <span>{service.group}</span>
            <span className="al-badge new">
              {service.availability === "low_stock" ? "Low stock" : "Account"}
            </span>
          </div>
          <h3>{service.name}</h3>

          <button
            type="button"
            className={`al-show-desc${expanded ? " is-open" : ""}`}
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? "Hide Description" : "Show Description"}
            <FiChevronDown className="al-desc-chevron" />
          </button>
          {expanded ? (
            <div className="al-card-description">
              <p>{descriptionText(service)}</p>
              <p className="al-card-hint">
                Quantity allowed: {service.min}–{service.max} · {service.stock}{" "}
                in stock
              </p>
            </div>
          ) : null}
        </div>

        <div className="al-card-buy">
          <span className="al-card-price">{formatMoney(service.price)}</span>
          <span className={`al-stock-badge ${soldOut ? "is-out" : "is-ok"}`}>
            <i aria-hidden="true" />
            {soldOut ? "Out of Stock" : `${service.stock} in stock`}
          </span>
          {lowBalance && !soldOut ? (
            <span className="al-card-lowbalance">
              <FiInfo /> Balance low
            </span>
          ) : null}
          <button
            type="button"
            className="al-buynow"
            onClick={() => onBuy(service)}
            disabled={soldOut}
          >
            {soldOut ? "SOLD OUT" : "BUY NOW"}
          </button>
        </div>
      </div>
    </article>
  );
}

function TelegramCard({ category, onBuy, balance }) {
  const [expanded, setExpanded] = useState(false);
  const soldOut = category.availability === "out_of_stock";
  const lowBalance = typeof balance === "number" && balance < category.price;

  return (
    <article className={`al-product-card${soldOut ? " is-sold-out" : ""}`}>
      <div className="al-card-main">
        <div className="al-card-media">
          <span
            className={`al-product-tone ${PRODUCT_TONE[category.product] || "is-disabled"}`}
          >
            <FiPackage />
          </span>
        </div>
        <div className="al-card-info">
          <div className="al-card-eyebrow">
            <span>{category.productLabel}</span>
            {category.countryCode ? (
              <span className="al-badge new">{category.countryCode}</span>
            ) : null}
          </div>
          <h3>{category.label}</h3>
          <button
            type="button"
            className={`al-show-desc${expanded ? " is-open" : ""}`}
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? "Hide Description" : "Show Description"}
            <FiChevronDown className="al-desc-chevron" />
          </button>
          {expanded ? (
            <div className="al-card-description">
              <p>{descriptionText(category)}</p>
            </div>
          ) : null}
        </div>
        <div className="al-card-buy">
          <span className="al-card-price">{formatMoney(category.price)}</span>
          <span className={`al-stock-badge ${soldOut ? "is-out" : "is-ok"}`}>
            <i aria-hidden="true" />
            {soldOut ? "Out of Stock" : `${category.available} available`}
          </span>
          {lowBalance && !soldOut ? (
            <span className="al-card-lowbalance">
              <FiInfo /> Balance low
            </span>
          ) : null}
          <button
            type="button"
            className="al-buynow"
            onClick={() => onBuy(category)}
            disabled={soldOut}
          >
            {soldOut ? "SOLD OUT" : "BUY NOW"}
          </button>
        </div>
      </div>
    </article>
  );
}

/* -------------------------------------------------------------- delivery UI */

function CopyField({ label, value }) {
  const [copied, setCopied] = useState(false);
  if (!value) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked - the value is visible for a manual copy */
    }
  };
  return (
    <div className="al-delivery-field">
      <small>{label}</small>
      <div>
        <code>{value}</code>
        <button type="button" className="al-ghost-button" onClick={copy}>
          {copied ? <FiCheck /> : <FiCopy />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

function DeliveryPanel({ items }) {
  const [revealed, setRevealed] = useState(false);
  if (!Array.isArray(items) || items.length === 0) return null;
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
          onClick={() => setRevealed((value) => !value)}
        >
          {revealed ? <FiEyeOff /> : <FiEye />} {revealed ? "Hide" : "Show"}
        </button>
      </div>
      {items.map((entry, index) => (
        <div className="al-delivery-block" key={entry.account || index}>
          <CopyField label={`Account ${index + 1}`} value={entry.account} />
          <CopyField label="Username / Email" value={entry.username} />
          <CopyField label="Password" value={entry.password} />
          {entry.extra ? (
            <CopyField label="Other information" value={entry.extra} />
          ) : null}
        </div>
      ))}
      {!revealed ? (
        <p className="al-delivery-hint">
          <FiEye /> Details are hidden on screen. Use Show to display them.
        </p>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ orders */

function OrderCard({ order, onRefreshed }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await refreshMarketOrder(order.id);
      if (!mountedRef.current) return;
      if (result?.order && typeof onRefreshed === "function") {
        onRefreshed(result.order);
      }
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

  const delivered =
    order.status === "completed" && Array.isArray(order.delivery);
  const canRefresh =
    order.status !== "completed" && order.paymentStatus !== "refunded";

  return (
    <article className={`al-purchase-card${open ? " is-open" : ""}`}>
      <div className="al-purchase-main">
        <div className="al-purchase-thumb">
          <span className={`al-product-tone ${statusTone(order.status)}`}>
            {order.kind === "telegram" ? <FiPackage /> : <FiShoppingBag />}
          </span>
        </div>
        <div className="al-purchase-info">
          <span className="al-purchase-cat">
            {order.kindLabel} · {order.productGroup || "Marketplace"}
          </span>
          <h3>{order.productName}</h3>
          <div className="al-purchase-meta">
            <span>
              Ref <code>{order.reference}</code>
            </span>
            <span>{formatWhen(order.createdAt)}</span>
            <span>Qty {order.quantity}</span>
          </div>
        </div>
        <div className="al-purchase-side">
          <strong>{formatMoney(order.amount)}</strong>
          <span className={`al-availability ${statusTone(order.status)}`}>
            {order.status === "completed" ? <FiCheckCircle /> : <FiLoader />}{" "}
            {order.statusLabel}
          </span>
        </div>
        <button
          type="button"
          className="al-purchase-toggle"
          aria-expanded={open}
          aria-label={open ? "Hide order details" : "Show order details"}
          onClick={() => setOpen((value) => !value)}
        >
          <FiChevronDown />
        </button>
      </div>

      {open ? (
        <div className="al-order-details">
          {order.status === "processing" || order.status === "pending" ? (
            <p className="al-order-processing">
              <FiInfo /> The provider is still preparing this order. You can
              check again without paying again.
            </p>
          ) : null}
          {order.status === "failed" || order.status === "cancelled" ? (
            <p className="al-order-failed">
              <FiAlertCircle />{" "}
              {order.failureMessage ||
                "The provider could not fulfil this order."}{" "}
              {order.refunded ? "Your wallet was refunded." : ""}
            </p>
          ) : null}

          {delivered ? <DeliveryPanel items={order.delivery} /> : null}

          {error ? (
            <p className="al-order-failed" role="alert">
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
              <FiRefreshCw className={busy ? "al-spin" : ""} />{" "}
              {busy ? "Checking…" : "Check again"}
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

/* ------------------------------------------------------------ data sections */

function SectionState({ loading, error, empty, emptyText, onRetry, children }) {
  if (loading) {
    return (
      <div className="al-state">
        <FiLoader className="al-spin" />
        <p>Loading…</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="al-state is-error" role="alert">
        <FiAlertCircle />
        <h3>Could not load this section</h3>
        <p>{error}</p>
        {onRetry ? (
          <button type="button" className="al-primary-button" onClick={onRetry}>
            Try again
          </button>
        ) : null}
      </div>
    );
  }
  if (empty) {
    return (
      <div className="al-state">
        <FiShoppingCart />
        <h3>{emptyText}</h3>
        <p>
          {emptyText === "No accounts match your search"
            ? "Try another application or clear the search."
            : "Products you buy will appear here with their delivery details."}
        </p>
      </div>
    );
  }
  return children;
}

/* ------------------------------------------------------- account marketplace */

/**
 * Applications the provider sells, in a fixed, recognisable order. Anything the
 * provider returns that is not listed here still gets its own tab under
 * "Other Services" - nothing is hidden and nothing is invented.
 */
const APP_ORDER = [
  "Facebook",
  "Instagram",
  "TikTok",
  "WhatsApp",
  "Telegram",
  "Google",
  "X",
];

const APP_ICON = {
  facebook: "facebook",
  instagram: "instagram",
  tiktok: "tiktok",
  whatsapp: "whatsapp",
  telegram: "telegram",
  google: "google",
  x: "x",
  twitter: "x",
  gmail: "gmail",
  youtube: "youtube",
  discord: "discord",
  snapchat: "snapchat",
  netflix: "netflix",
  spotify: "spotify",
  apple: "apple",
  microsoft: "microsoft",
  outlook: "outlook",
  yahoo: "yahoo",
  linkedin: "linkedin",
  reddit: "reddit",
  tinder: "tinder",
  amazon: "amazon",
  paypal: "paypal",
  github: "github",
  steam: "steam",
  airbnb: "airbnb",
  uber: "uber",
};

/** Application group -> logo key. Real brand marks only (see AppLogo.jsx). */
function appLogoKey(service) {
  const group = String(service.group || "").toLowerCase();
  const head = group.split(/[\s-]+/)[0];
  if (APP_ICON[group]) return APP_ICON[group];
  if (APP_ICON[head]) return APP_ICON[head];
  return "other";
}

function appSortIndex(label) {
  const idx = APP_ORDER.findIndex(
    (name) => name.toLowerCase() === String(label).toLowerCase(),
  );
  return idx === -1 ? APP_ORDER.length : idx;
}

export function AccountMarketplace({ balance }) {
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("all");
  const [reloadKey, setReloadKey] = useState(0);
  const [selected, setSelected] = useState(null);
  const [buying, setBuying] = useState(false);
  const [failure, setFailure] = useState(null);
  const [done, setDone] = useState(null);

  const load = useCallback(async (signal) => {
    setLoading(true);
    try {
      const payload = await fetchAccountServices({ signal });
      setServices(
        Array.isArray(payload?.services)
          ? payload.services.filter((service) => service.enabled !== false)
          : [],
      );
      setError("");
    } catch (loadError) {
      if (loadError?.name === "AbortError") return;
      setError(loadError?.message || "Accounts could not be loaded.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load, reloadKey]);

  // Grouped by the provider's own application name (display_group).
  const appGroups = useMemo(() => {
    const map = new Map();
    services.forEach((service) => {
      const label = service.group || "Other Services";
      const entry = map.get(label) || {
        id: label,
        label,
        logo: appLogoKey(service),
        count: 0,
        stock: 0,
      };
      entry.count += 1;
      entry.stock += Number(service.stock) || 0;
      map.set(label, entry);
    });
    return [...map.values()].sort((a, b) => {
      const order = appSortIndex(a.label) - appSortIndex(b.label);
      return order !== 0 ? order : a.label.localeCompare(b.label);
    });
  }, [services]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return services.filter((service) => {
      if (group !== "all" && (service.group || "Other Services") !== group) {
        return false;
      }
      if (!q) return true;
      return `${service.name} ${service.group} ${service.description}`
        .toLowerCase()
        .includes(q);
    });
  }, [services, group, search]);

  const startBuy = (service) => {
    setFailure(null);
    setDone(null);
    setSelected(service);
  };

  const confirmBuy = async (quantity) => {
    if (buying || !selected) return;
    setBuying(true);
    setFailure(null);
    try {
      const result = await purchaseAccount({
        serviceId: selected.id,
        quantity,
        idempotencyKey: newIdempotencyKey(),
      });
      if (typeof result?.balance === "number")
        setBalance(result.balance, "purchase");
      setDone(result?.order || null);
      setSelected(null);
      pushNotification({
        type: "purchase",
        title: "Account purchase successful",
        description: `${result?.order?.productName || "Account"} · ${result?.order?.reference || ""}`,
        path: "/my-purchases?tab=accounts",
      });
      setReloadKey((value) => value + 1);
    } catch (purchaseError) {
      const code = purchaseError?.code || "";
      setFailure({
        tone: code === "INSUFFICIENT_FUNDS" ? "warning" : "error",
        title:
          code === "INSUFFICIENT_FUNDS"
            ? "Wallet balance is too low"
            : code === "OUT_OF_STOCK" ||
                code === "UNAVAILABLE" ||
                code === "PRODUCT_DISABLED"
              ? "No longer available"
              : "Purchase not completed",
        message:
          purchaseError?.message ||
          "The purchase could not be completed. Nothing was charged.",
      });
    } finally {
      setBuying(false);
    }
  };

  return (
    <div className="al-section">
      <div className="al-toolbar">
        <label className="al-purchases-search">
          <FiSearch />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search accounts by name or application"
            aria-label="Search accounts"
          />
        </label>
        <div className="al-toolbar-right">
          <button
            type="button"
            className={`al-refresh${loading ? " is-busy" : ""}`}
            onClick={() => setReloadKey((value) => value + 1)}
            disabled={loading}
            aria-label="Refresh accounts"
          >
            <FiRefreshCw className={loading ? "al-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Application selector - the same "category card" pattern as the
          Local Marketplace, but each tab is a real application with its own
          official logo. */}
      {appGroups.length > 0 ? (
        <nav className="al-categories" aria-label="Account applications">
          <button
            type="button"
            className={`al-category${group === "all" ? " active" : ""}`}
            onClick={() => setGroup("all")}
          >
            <span className="al-category-icon">
              <FiGrid />
            </span>
            <span>
              <strong>All applications</strong>
              <small>
                {services.length} option{services.length === 1 ? "" : "s"}
              </small>
            </span>
          </button>
          {appGroups.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`al-category${group === entry.id ? " active" : ""}`}
              onClick={() => setGroup(group === entry.id ? "all" : entry.id)}
            >
              <span className="al-category-icon">
                <AppLogo category={entry.logo} size={30} title={entry.label} />
              </span>
              <span>
                <strong>{entry.label}</strong>
                <small>
                  {entry.count} option{entry.count === 1 ? "" : "s"}
                </small>
              </span>
            </button>
          ))}
        </nav>
      ) : null}

      {done ? (
        <div className="al-confirmation" role="status">
          <span className="al-confirmation-icon">
            <FiCheckCircle />
          </span>
          <div>
            <h3>Purchase confirmed</h3>
            <p>
              <strong>{done.productName}</strong> · reference{" "}
              <code>{done.reference}</code>.{" "}
              {done.status === "completed"
                ? "Your account details are ready in My Purchases."
                : "The provider is still processing it - it is listed in My Purchases."}
            </p>
            <Link to="/my-purchases?tab=accounts" className="al-primary-button">
              View in My Purchases
            </Link>
          </div>
        </div>
      ) : null}

      <SectionState
        loading={loading}
        error={error}
        empty={!loading && !error && visible.length === 0}
        emptyText="No accounts match your search"
        onRetry={() => setReloadKey((value) => value + 1)}
      >
        <div className="al-product-grid">
          {visible.map((service) => (
            <AccountCard
              key={service.id}
              service={service}
              balance={balance}
              onBuy={startBuy}
            />
          ))}
        </div>
      </SectionState>

      {selected ? (
        <BuyConfirm
          item={selected}
          unitLabel={selected.group}
          buying={buying}
          failure={failure}
          onCancel={() => {
            if (!buying) {
              setSelected(null);
              setFailure(null);
            }
          }}
          onConfirm={confirmBuy}
        />
      ) : null}
    </div>
  );
}
/* ----------------------------------------------------- telegram marketplace */

export function TelegramMarketplace({ balance }) {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [product, setProduct] = useState("all");
  const [reloadKey, setReloadKey] = useState(0);
  const [selected, setSelected] = useState(null);
  const [buying, setBuying] = useState(false);
  const [failure, setFailure] = useState(null);
  const [done, setDone] = useState(null);

  const load = useCallback(async (signal) => {
    setLoading(true);
    try {
      const payload = await fetchTelegramCategories({ signal });
      setCategories(
        Array.isArray(payload?.categories)
          ? payload.categories.filter((category) => category.enabled !== false)
          : [],
      );
      setError("");
    } catch (loadError) {
      if (loadError?.name === "AbortError") return;
      setError(loadError?.message || "Telegram products could not be loaded.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load, reloadKey]);

  // Grouped by the product family the provider actually returned.
  const products = useMemo(() => {
    const map = new Map();
    categories.forEach((category) => {
      const key = category.product || "other";
      const entry = map.get(key) || {
        id: key,
        label: category.productLabel || "Other Telegram product",
        count: 0,
        available: 0,
      };
      entry.count += 1;
      entry.available += Number(category.available) || 0;
      map.set(key, entry);
    });
    return [...map.values()];
  }, [categories]);

  const visible = useMemo(
    () =>
      product === "all"
        ? categories
        : categories.filter((category) => (category.product || "other") === product),
    [categories, product],
  );

  const startBuy = (category) => {
    setFailure(null);
    setDone(null);
    setSelected(category);
  };

  const confirmBuy = async (quantity) => {
    if (buying || !selected) return;
    setBuying(true);
    setFailure(null);
    try {
      const result = await purchaseTelegramProduct({
        categoryId: selected.id,
        quantity,
        idempotencyKey: newIdempotencyKey(),
      });
      if (typeof result?.balance === "number")
        setBalance(result.balance, "purchase");
      setDone(result?.order || null);
      setSelected(null);
      pushNotification({
        type: "purchase",
        title: "Telegram purchase successful",
        description: `${result?.order?.productName || "Telegram"} · ${result?.order?.reference || ""}`,
        path: "/my-purchases?tab=telegram",
      });
      setReloadKey((value) => value + 1);
    } catch (purchaseError) {
      const code = purchaseError?.code || "";
      setFailure({
        tone: code === "INSUFFICIENT_FUNDS" ? "warning" : "error",
        title:
          code === "INSUFFICIENT_FUNDS"
            ? "Wallet balance is too low"
            : code === "OUT_OF_STOCK" ||
                code === "UNAVAILABLE" ||
                code === "PRODUCT_DISABLED"
              ? "No longer available"
              : "Purchase not completed",
        message:
          purchaseError?.message ||
          "The purchase could not be completed. Nothing was charged.",
      });
    } finally {
      setBuying(false);
    }
  };

  return (
    <div className="al-section">
      <div className="al-toolbar">
        <p className="al-toolbar-note">
          Live Telegram products from the provider - prices are shown exactly as
          the provider returns them.
        </p>
        <div className="al-toolbar-right">
          <button
            type="button"
            className={`al-refresh${loading ? " is-busy" : ""}`}
            onClick={() => setReloadKey((value) => value + 1)}
            disabled={loading}
            aria-label="Refresh Telegram products"
          >
            <FiRefreshCw className={loading ? "al-spin" : ""} />
          </button>
        </div>
      </div>

      {products.length > 1 ? (
        <nav className="al-categories" aria-label="Telegram products">
          <button
            type="button"
            className={`al-category${product === "all" ? " active" : ""}`}
            onClick={() => setProduct("all")}
          >
            <span className="al-category-icon">
              <FiGrid />
            </span>
            <span>
              <strong>All products</strong>
              <small>
                {categories.length} option{categories.length === 1 ? "" : "s"}
              </small>
            </span>
          </button>
          {products.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`al-category${product === entry.id ? " active" : ""}`}
              onClick={() => setProduct(product === entry.id ? "all" : entry.id)}
            >
              <span className="al-category-icon">
                <FiPackage />
              </span>
              <span>
                <strong>{entry.label}</strong>
                <small>
                  {entry.count} option{entry.count === 1 ? "" : "s"}
                </small>
              </span>
            </button>
          ))}
        </nav>
      ) : null}

      {done ? (
        <div className="al-confirmation" role="status">
          <span className="al-confirmation-icon">
            <FiCheckCircle />
          </span>
          <div>
            <h3>Purchase confirmed</h3>
            <p>
              <strong>{done.productName}</strong> · reference{" "}
              <code>{done.reference}</code>.{" "}
              {done.status === "completed"
                ? "Your Telegram details are ready in My Purchases."
                : "The provider is still processing it - it is listed in My Purchases."}
            </p>
            <Link to="/my-purchases?tab=telegram" className="al-primary-button">
              View in My Purchases
            </Link>
          </div>
        </div>
      ) : null}

      <SectionState
        loading={loading}
        error={error}
        empty={!loading && !error && visible.length === 0}
        emptyText="No Telegram products available"
        onRetry={() => setReloadKey((value) => value + 1)}
      >
        <div className="al-product-grid">
          {visible.map((category) => (
            <TelegramCard
              key={category.id}
              category={category}
              balance={balance}
              onBuy={startBuy}
            />
          ))}
        </div>
      </SectionState>

      {selected ? (
        <BuyConfirm
          item={selected}
          unitLabel={selected.productLabel || "Telegram"}
          buying={buying}
          failure={failure}
          onCancel={() => {
            if (!buying) {
              setSelected(null);
              setFailure(null);
            }
          }}
          onConfirm={confirmBuy}
        />
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------- my market orders */

/** How many recent orders of one family are fetched (the server's max). */
const ORDERS_LIMIT = 100;

export function MarketOrdersSection({ kind = "", emptyText = "No orders yet" }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(
    async (signal) => {
      setLoading(true);
      try {
        // Fetch the family first, then look up the delivery of the orders that
        // are already completed - the list itself never carries account data.
        const payload = await fetchMyMarketOrders({
          kind,
          limit: ORDERS_LIMIT,
          signal,
        });
        const items = Array.isArray(payload?.items) ? payload.items : [];
        const completed = items.filter(
          (order) => order.status === "completed" && !order.delivery,
        );
        const deliveries = await Promise.all(
          completed.map((order) =>
            fetchAccountOrder(order.id, { signal })
              .then((result) => [order.id, result?.order?.delivery || null])
              .catch(() => [order.id, null]),
          ),
        );
        const byId = new Map(deliveries);
        setOrders(
          items.map((order) =>
            byId.has(order.id)
              ? { ...order, delivery: byId.get(order.id) }
              : order,
          ),
        );
        setError("");
      } catch (loadError) {
        if (loadError?.name === "AbortError") return;
        setError(loadError?.message || "Your orders could not be loaded.");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [kind],
  );

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load, reloadKey]);

  const onRefreshed = (next) => {
    setOrders((current) =>
      current.map((order) => (order.id === next.id ? next : order)),
    );
  };

  return (
    <div className="al-section">
      <div className="al-toolbar">
        <p className="al-toolbar-note">
          Orders placed on the provider marketplace. Open one to see its status
          or the delivered details.
        </p>
        <div className="al-toolbar-right">
          <button
            type="button"
            className={`al-refresh${loading ? " is-busy" : ""}`}
            onClick={() => setReloadKey((value) => value + 1)}
            disabled={loading}
            aria-label="Refresh orders"
          >
            <FiRefreshCw className={loading ? "al-spin" : ""} />
          </button>
        </div>
      </div>

      <SectionState
        loading={loading}
        error={error}
        empty={!loading && !error && orders.length === 0}
        emptyText={emptyText}
        onRetry={() => setReloadKey((value) => value + 1)}
      >
        <div className="al-purchases-list">
          {orders.map((order) => (
            <OrderCard key={order.id} order={order} onRefreshed={onRefreshed} />
          ))}
        </div>
      </SectionState>
    </div>
  );
}
