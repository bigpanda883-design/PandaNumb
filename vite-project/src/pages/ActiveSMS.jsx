import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FiPhone,
  FiRefreshCw,
  FiClock,
  FiCheckCircle,
  FiMessageSquare,
  FiXCircle,
  FiArrowRight,
  FiAlertCircle,
} from "react-icons/fi";
import { Link } from "react-router-dom";
import {
  fetchMyNumbers,
  fetchVerificationStatus,
} from "../services/numbersApi";
import { AppLogo } from "./marketplace/AppLogo";
import "../CSS/dashboard/pages/ActiveSMS.css";

/**
 * Service ids in this shop (e.g. "whatsapp") that map onto a category logo.
 * The catalogue and the marketplace use the same keys, so the same official
 * logo appears on both sides.
 */
const LOGO_CATEGORY = {
  whatsapp: "whatsapp",
  telegram: "telegram",
  instagram: "instagram",
  facebook: "facebook",
  gmail: "gmail",
  google: "google",
  discord: "discord",
  snapchat: "snapchat",
  tiktok: "tiktok",
  twitter: "x",
  x: "x",
  apple: "apple",
  microsoft: "microsoft",
  outlook: "outlook",
  yahoo: "yahoo",
};

/** Purchases the provider has closed: no further SMS can arrive. */
const CLOSED = new Set(["COMPLETED", "CANCELLED", "EXPIRED", "CLOSED"]);

/**
 * Providers typically hold a number for ~20 minutes before it closes. This is
 * DISPLAY ONLY and is clearly labelled as an estimate: it is derived from the
 * purchase time, never presented as a fact about the provider's timer.
 */
const HOLD_WINDOW_MS = 20 * 60 * 1000;

function statusOf(item) {
  if (item.code) return "CODE_RECEIVED";
  return String(item.status || "WAITING").toUpperCase();
}

function statusMeta(status) {
  switch (status) {
    case "CODE_RECEIVED":
    case "COMPLETED":
      return { label: "Code received", tone: "success" };
    case "CANCELLED":
      return { label: "Cancelled", tone: "muted" };
    case "EXPIRED":
      return { label: "Expired", tone: "danger" };
    case "FAILED":
      return { label: "Failed", tone: "danger" };
    default:
      return { label: "Waiting for SMS", tone: "waiting" };
  }
}

function serviceLabel(item) {
  const raw = item.serviceId || item.service || "";
  const known = {
    whatsapp: "WhatsApp",
    telegram: "Telegram",
    instagram: "Instagram",
    facebook: "Facebook",
    gmail: "Gmail",
    google: "Google",
    discord: "Discord",
    snapchat: "Snapchat",
    tiktok: "TikTok",
    twitter: "X (Twitter)",
  };
  const key = String(raw).toLowerCase();
  return known[key] || item.service || raw || "Service";
}

function logoFor(item) {
  const key = String(item.serviceId || item.service || "").toLowerCase();
  return LOGO_CATEGORY[key] || key;
}

/** mm:ss left in the hold window, or null when the window has passed. */
function remainingLabel(createdAt, now) {
  const created = new Date(createdAt || 0).getTime();
  if (!Number.isFinite(created)) return null;
  const left = created + HOLD_WINDOW_MS - now;
  if (left <= 0) return { expired: true, text: "Window elapsed" };
  const minutes = Math.floor(left / 60000);
  const seconds = Math.floor((left % 60000) / 1000);
  return {
    expired: false,
    text: `${minutes}:${String(seconds).padStart(2, "0")} left`,
  };
}

function StatusPill({ status }) {
  const meta = statusMeta(status);
  return (
    <span className={`sms-status is-${meta.tone}`}>
      {meta.tone === "waiting" ? <FiClock /> : null}
      {meta.tone === "success" ? <FiCheckCircle /> : null}
      {meta.tone === "danger" ? <FiXCircle /> : null}
      {meta.label}
    </span>
  );
}

function SmsCard({ item, now, onRetrieved }) {
  const status = statusOf(item);
  const closed = CLOSED.has(status) && !item.code;
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");

  const remaining = closed ? null : remainingLabel(item.createdAt, now);

  const checkNow = useCallback(async () => {
    setChecking(true);
    setCheckError("");
    try {
      const result = await fetchVerificationStatus(item.id);
      if (result?.code) onRetrieved(item.id, result.code, result.receivedAt);
      else if (result?.status) onRetrieved(item.id, null, null, result.status);
    } catch (error) {
      setCheckError(error?.message || "Could not check for a new message.");
    } finally {
      setChecking(false);
    }
  }, [item.id, onRetrieved]);

  return (
    <article className="sms-card">
      <header className="sms-card-head">
        <div className="sms-app">
          <AppLogo category={logoFor(item)} size={42} />
          <div>
            <strong>{serviceLabel(item)}</strong>
            <small>
              {[item.countryName, item.countryCode?.toUpperCase()]
                .filter(Boolean)
                .join(" · ") || "Number order"}
            </small>
          </div>
        </div>
        <StatusPill status={status} />
      </header>

      <div className="sms-number">
        <FiPhone aria-hidden="true" />
        <span>{item.number || "—"}</span>
      </div>

      {item.code ? (
        <div className="sms-message" aria-live="polite">
          <div className="sms-message-head">
            <FiMessageSquare />
            <strong>SMS received</strong>
            {item.receivedAt ? (
              <small>{new Date(item.receivedAt).toLocaleString("en-NG")}</small>
            ) : null}
          </div>
          <p className="sms-code">{item.code}</p>
        </div>
      ) : (
        <div className="sms-message is-waiting">
          <div className="sms-message-head">
            <FiMessageSquare />
            <strong>No SMS yet</strong>
          </div>
          <p>
            A message sent to this number will appear here. Use the number in
            the app you are signing up for, then check back.
          </p>
        </div>
      )}

      <footer className="sms-card-foot">
        <span className={`sms-expiry${remaining?.expired ? " is-past" : ""}`}>
          <FiClock />
          {remaining
            ? remaining.text
            : item.code
              ? "Delivered"
              : "Waiting window closed"}
          <i className="sms-expiry-note">estimated</i>
        </span>
        <div className="sms-card-actions">
          {item.price ? <span className="sms-price">{item.price}</span> : null}
          <button
            type="button"
            className="sms-check-btn"
            onClick={checkNow}
            disabled={checking || closed}
          >
            <FiRefreshCw className={checking ? "spin-icon" : ""} />
            {checking ? "Checking…" : closed ? "Closed" : "Check for SMS"}
          </button>
        </div>
      </footer>
      {checkError ? (
        <p className="sms-inline-error" role="alert">
          {checkError}
        </p>
      ) : null}
    </article>
  );
}

function ActiveSMS() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [filter, setFilter] = useState("active");
  const mountedRef = useRef(true);
  const requestRef = useRef(null);

  const load = useCallback(async ({ silent = false } = {}) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const numbers = await fetchMyNumbers({ signal: controller.signal });
      if (controller.signal.aborted || !mountedRef.current) return;
      // Newest first - an order just bought must be at the top.
      const sorted = [...(Array.isArray(numbers) ? numbers : [])].sort(
        (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0),
      );
      setOrders(sorted);
      setError("");
    } catch (loadError) {
      if (loadError?.name === "AbortError" || controller.signal.aborted) return;
      setError(
        loadError?.message ||
          "Your SMS orders could not be loaded. Please try again.",
      );
    } finally {
      if (!controller.signal.aborted && mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    // Deferred one microtask so the first fetch is not a synchronous state
    // change inside the effect body.
    Promise.resolve().then(() => load());
    return () => {
      mountedRef.current = false;
      requestRef.current?.abort();
    };
  }, [load]);

  // A single one-second clock drives every "time left" label, instead of one
  // interval per card.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Refresh when the tab comes back: a code may have arrived while it was away.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") load({ silent: true });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  const handleRetrieved = useCallback((id, code, receivedAt, status) => {
    setOrders((current) =>
      current.map((item) =>
        item.id === id
          ? {
              ...item,
              ...(code
                ? {
                    code,
                    codeReceived: true,
                    receivedAt: receivedAt || new Date().toISOString(),
                  }
                : {}),
              ...(status ? { status } : {}),
            }
          : item,
      ),
    );
  }, []);

  const counts = useMemo(() => {
    const active = orders.filter(
      (item) => !CLOSED.has(statusOf(item)) || item.code,
    );
    return {
      all: orders.length,
      active: active.length,
      received: orders.filter((item) => Boolean(item.code)).length,
    };
  }, [orders]);

  const visible = useMemo(() => {
    if (filter === "received")
      return orders.filter((item) => Boolean(item.code));
    if (filter === "closed")
      return orders.filter((item) => CLOSED.has(statusOf(item)) && !item.code);
    return orders.filter((item) => !CLOSED.has(statusOf(item)) || item.code);
  }, [orders, filter]);

  return (
    <section className="dashboard-section-page active-sms-page">
      <header className="sms-hero">
        <div>
          <span className="section-overline">ACTIVE SMS</span>
          <h1>Your numbers &amp; SMS</h1>
          <p>
            Every number you bought, the messages sent to it, and how long the
            provider is likely to keep it open.
          </p>
        </div>
        <button
          type="button"
          className="sms-refresh-btn"
          onClick={() => load({ silent: true })}
          disabled={refreshing || loading}
        >
          <FiRefreshCw className={refreshing ? "spin-icon" : ""} />
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </header>

      <div className="sms-tabs" role="tablist" aria-label="Filter orders">
        {[
          { id: "active", label: "Active", count: counts.active },
          { id: "received", label: "SMS received", count: counts.received },
          { id: "closed", label: "Closed", count: counts.all - counts.active },
          { id: "all", label: "All orders", count: counts.all },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filter === tab.id}
            className={`sms-tab${filter === tab.id ? " active" : ""}`}
            onClick={() => setFilter(tab.id)}
          >
            {tab.label}
            <span>{tab.count}</span>
          </button>
        ))}
      </div>

      {error ? (
        <div className="sms-error" role="alert">
          <FiAlertCircle />
          <div>
            <strong>Could not load your numbers</strong>
            <p>{error}</p>
          </div>
          <button type="button" onClick={() => load()}>
            Try again
          </button>
        </div>
      ) : loading ? (
        // Skeletons, not a blank screen: the layout is already in place and the
        // page never looks empty while the first request runs.
        <div className="sms-grid" aria-busy="true" aria-live="polite">
          {[0, 1, 2].map((i) => (
            <div className="sms-card is-skeleton" key={i} aria-hidden="true">
              <div className="sms-skel sms-skel-logo" />
              <div
                className="sms-skel sms-skel-line"
                style={{ width: "55%" }}
              />
              <div
                className="sms-skel sms-skel-line"
                style={{ width: "80%" }}
              />
              <div className="sms-skel sms-skel-block" />
            </div>
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="sms-empty">
          <FiMessageSquare />
          <h2>
            {orders.length === 0 ? "No SMS orders yet" : "Nothing in this view"}
          </h2>
          <p>
            {orders.length === 0
              ? "Buy a number and it will appear here, with the SMS it receives."
              : "Switch the tab above to see your other orders."}
          </p>
          {orders.length === 0 ? (
            <Link to="/buy" className="sms-empty-cta">
              Buy a number <FiArrowRight />
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="sms-grid">
          {visible.map((item) => (
            <SmsCard
              key={item.id}
              item={item}
              now={now}
              onRetrieved={handleRetrieved}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export default ActiveSMS;
