/**
 * Admin Dashboard - Overview.
 *
 * Every figure comes from GET /api/admin/dashboard/analytics, which sums REAL
 * completed customer purchases: number orders and marketplace sales, each
 * counted once, with pending/failed/cancelled/refunded rows excluded. Nothing
 * on this page is a placeholder, and the chart draws the SAME series the KPI
 * cards read, so a bar can never disagree with a total.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FiActivity,
  FiBarChart2,
  FiCreditCard,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiShoppingBag,
  FiTrendingUp,
  FiUsers,
  FiWifi,
} from "react-icons/fi";
import { useNavigate } from "react-router-dom";
import { fetchAdminAnalytics, fetchAdminStatus } from "../../services/apiClient";
import { formatDate, formatNaira, formatRelative, formatRevenue } from "./format";
// Shared admin shell + primitives, then the Overview page's own stylesheet.
import "../../CSS/dashboard/admin/admin.css";
import "../../CSS/dashboard/pages/AdminDashboard.css";

/* ---------------------------------------------------------------- motion helpers */

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Eases a displayed number from 0 to `value` so KPI figures count up instead of
 * snapping. Values already rendered once (after a Refresh) animate from the old
 * number, so a data refresh reads as a change rather than a flash.
 *
 * The counting runs inside requestAnimationFrame callbacks - an external system
 * driving the update - never a synchronous setState in an effect body, which
 * React would flag as a cascading render (react-hooks/set-state-in-effect).
 */
function useCountUp(value, duration = 900) {
  const target = Number(value) || 0;
  const [display, setDisplay] = useState(() =>
    prefersReducedMotion() ? target : 0,
  );
  const fromRef = useRef(0);

  useEffect(() => {
    const reduced = prefersReducedMotion();
    const from = fromRef.current;
    const delta = target - from;
    let frame = requestAnimationFrame(() => {
      if (reduced || delta === 0) {
        setDisplay(target);
        fromRef.current = target;
        return;
      }
      const started = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - started) / duration);
        // easeOutCubic - fast start, soft landing
        const eased = 1 - Math.pow(1 - t, 3);
        setDisplay(from + delta * eased);
        if (t < 1) frame = requestAnimationFrame(step);
        else fromRef.current = target;
      };
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, duration]);

  return display;
}

/** A truthful y-axis ceiling
  const target = Number(value) || 0;
  const [display, setDisplay] = useState(() =>
    prefersReducedMotion() ? target : 0,
  );
  const fromRef = useRef(0);

  useEffect(() => {
    if (prefersReducedMotion()) {
      fromRef.current = target;
      let settleFrame = requestAnimationFrame(() => setDisplay(target));
      return () => cancelAnimationFrame(settleFrame);
    }
    const from = fromRef.current;
    const delta = target - from;
    if (delta === 0) {
      let settleFrame = requestAnimationFrame(() => setDisplay(target));
      return () => cancelAnimationFrame(settleFrame);
    }
    let frame = 0;
    const started = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - started) / duration);
      // easeOutCubic - fast start, soft landing
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(from + delta * eased);
      if (t < 1) frame = requestAnimationFrame(step);
      else fromRef.current = target;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, duration]);

  return display;
}

/**
 * A truthful y-axis ceiling: the next "round" number above the peak, so the
 * gridlines read 0 / 25k / 50k instead of an arbitrary maximum.
 */
function niceCeiling(value) {
  const peak = Number(value) || 0;
  if (peak <= 0) return 0;
  const magnitude = Math.pow(10, Math.floor(Math.log10(peak)));
  const step = magnitude / 2;
  return Math.ceil(peak / step) * step;
}

function compactNaira(value) {
  const number = Number(value) || 0;
  if (number >= 1_000_000) return `₦${(number / 1_000_000).toFixed(1)}m`;
  if (number >= 1_000) return `₦${Math.round(number / 1000)}k`;
  return `₦${Math.round(number)}`;
}

/**
 * One bar of the revenue chart.
 *
 * The bar height is a PERCENTAGE of the axis ceiling, and an empty day renders
 * as a flat, muted sliver rather than a zero-height element. That is what
 * removes the "broken straight line": previously a URL/series mismatch could
 * render one point, and a single point with a stroke is a line from nowhere to
 * nowhere. Bars always describe a fixed 14-day window, so a gap is a real zero.
 */
function RevenueBar({ point, ceiling, index, total, format }) {
  const [hovered, setHovered] = useState(false);
  const ratio = ceiling > 0 ? point.revenue / ceiling : 0;
  const height = point.revenue > 0 ? Math.max(6, ratio * 100) : 0;
  // The tooltip is centred on its bar; at either end of the chart it is re-anchored
  // so it can never spill past the card edge.
  const edge =
    index === 0 ? " is-first" : index === total - 1 ? " is-last" : "";
  return (
    <li
      className={`ov-bar-wrap${hovered ? " is-hovered" : ""}${edge}`}
      style={{ "--ov-i": index }}
    >
      <button
        type="button"
        className={`ov-bar${point.revenue > 0 ? "" : " is-empty"}`}
        style={{
          "--bar-height": `${height}%`,
          "--ov-i": index,
        }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setHovered(true)}
        onBlur={() => setHovered(false)}
        aria-label={`${point.dateLabel}: ${format(point.revenue)} from ${
          point.purchases
        } purchase(s)`}
      >
        <span className="ov-bar-track">
          <span className="ov-bar-cap" />
        </span>
        <span className="ov-bar-tip" role="presentation">
          <strong>{format(point.revenue)}</strong>
          <small>
            {point.label} {point.dateLabel} · {point.purchases} purchase
            {point.purchases === 1 ? "" : "s"}
          </small>
        </span>
      </button>
    </li>
  );
}

function RevenueChart({ series, isLoading }) {
  const ceiling = useMemo(
    () => niceCeiling(Math.max(...series.map((p) => p.revenue), 0)),
    [series],
  );
  const total = series.reduce((sum, point) => sum + point.revenue, 0);
  const hasData = total > 0;

  if (isLoading) {
    return (
      <div className="ov-chart-skeleton" aria-hidden="true">
        {[42, 66, 30, 78, 52, 88, 60, 48, 72, 40, 84, 58, 70, 54].map((h, i) => (
          <i key={i} style={{ "--h": `${h}%`, "--d": `${i * 40}ms` }} />
        ))}
      </div>
    );
  }

  return (
    <div
      className="admin-chart ov-chart"
      role="group"
      aria-label={`Revenue for the last ${series.length} days`}
    >
      <div className="ov-chart-yaxis" aria-hidden="true">
        {[1, 0.75, 0.5, 0.25, 0].map((step) => (
          <span key={step}>{compactNaira(ceiling * step)}</span>
        ))}
      </div>
      <div className="ov-chart-plot">
        <div className="admin-chart-grid" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
        {!hasData ? (
          <div className="ov-chart-empty-state">
            <FiBarChart2 aria-hidden="true" />
            <p>No completed purchases in this period</p>
            <small>Revenue appears here as soon as a customer buys.</small>
          </div>
        ) : null}
        <ul className="ov-bars">
          {series.map((point, index) => (
            <RevenueBar
              key={point.date}
              point={point}
              ceiling={ceiling}
              index={index}
              total={series.length}
              format={formatRevenue}
            />
          ))}
        </ul>
        <div className="ov-bars-axis" aria-hidden="true">
          {series.map((point, index) => {
            // Label every third day, and always the newest, so the axis stays
            // readable at 14 days on a laptop and on a phone. A labelled day is
            // never one whose label would collide with its neighbour.
            const isLast = index === series.length - 1;
            const show = isLast || (series.length - 1 - index) % 3 === 0;
            return (
              <span
                key={point.date}
                className={show ? "is-labelled" : "is-blank"}
                style={{ "--ov-i": index }}
              >
                <small>{show ? point.dateLabel : "\u00a0"}</small>
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function StatusBadge({ value }) {
  const status = String(value || "Unknown").toUpperCase();
  const tone =
    status === "COMPLETED" || status === "SUCCESSFUL" || status === "PAID"
      ? "success"
      : status === "PENDING" || status === "WAITING"
        ? "pending"
        : status === "FAILED" ||
            status === "CANCELLED" ||
            status === "REFUNDED"
          ? "danger"
          : "neutral";
  return <span className={`admin-status-pill ${tone}`}>{status}</span>;
}

function AdminDashboard() {
  const navigate = useNavigate();
  const [analytics, setAnalytics] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [hasAccess, setHasAccess] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [recentSearch, setRecentSearch] = useState("");
  const [fetchedAt, setFetchedAt] = useState(null);
  const isFirstLoad = !fetchedAt;

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setIsLoading(true);
    setError("");
    try {
      await fetchAdminStatus();
      setHasAccess(true);
      const data = await fetchAdminAnalytics({ days: 14 });
      setAnalytics(data);
      setLastUpdated(new Date());
      setFetchedAt((previous) => previous ?? Date.now());
    } catch (loadError) {
      setHasAccess(loadError?.status === 403 ? false : null);
      setError(
        loadError?.status === 403
          ? "Administrator access is not enabled for this account."
          : loadError?.message || "Admin data could not be loaded.",
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  // The first load is deferred one microtask: it runs immediately after mount
  // but outside the commit phase, which is what the project's React rules ask
  // of an effect that sets state (see useAsyncResource).
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) load();
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  // Background refresh so a new successful purchase shows up without the
  // operator reloading. Silent (no spinner) and paused while the tab is hidden.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        load({ silent: true });
      }
    }, 60 * 1000);
    return () => clearInterval(timer);
  }, [load]);

  const revenue = analytics?.revenue;
  const users = analytics?.users;
  const series = useMemo(() => analytics?.series || [], [analytics]);
  const recent = useMemo(
    () => analytics?.recentTransactions || [],
    [analytics],
  );
  const windowTotal = series.reduce((sum, point) => sum + point.revenue, 0);
  const windowCount = series.reduce((sum, point) => sum + point.purchases, 0);

  // Animated figures for the KPI cards and the liabilities card.
  const showTrend = fetchedAt !== null;
  const usersCount = useCountUp(showTrend ? users?.total || 0 : 0);
  const onlineCount = useCountUp(showTrend ? users?.online || 0 : 0);
  const purchasesCount = useCountUp(showTrend ? analytics?.purchases?.total || 0 : 0);
  const todayCount = useCountUp(showTrend ? analytics?.purchases?.today || 0 : 0);
  const revenueCount = useCountUp(showTrend ? revenue?.total || 0 : 0, 1100);
  const liabilitiesCount = useCountUp(
    showTrend ? analytics?.liabilities || 0 : 0,
  );

  const filteredRecent = useMemo(() => {
    const query = recentSearch.trim().toLowerCase();
    if (!query) return recent;
    return recent.filter((item) =>
      `${item.customerName} ${item.customerEmail} ${item.reference} ${item.productName}`
        .toLowerCase()
        .includes(query),
    );
  }, [recent, recentSearch]);

  const skeleton = isFirstLoad && isLoading;

  return (
    <div className={`admin-dashboard-page${skeleton ? " is-loading" : ""}`}>
      {error && (
        <div className="admin-dashboard-alert" role="alert">
          <FiShield aria-hidden="true" />
          <span>{error}</span>
          {hasAccess !== false && (
            <button type="button" onClick={load}>
              <FiRefreshCw aria-hidden="true" /> Retry
            </button>
          )}
        </div>
      )}

      {hasAccess === false ? (
        <section className="admin-access-state">
          <FiShield aria-hidden="true" />
          <h1>Administrator access required</h1>
          <p>Sign in with an account that has a staff role on this server.</p>
          <button type="button" onClick={() => navigate("/login")}>
            Sign in
          </button>
        </section>
      ) : (
        <>
          <section className="admin-hero-banner">
            <div className="admin-hero-copy">
              <span>
                <FiTrendingUp aria-hidden="true" /> Admin Dashboard
              </span>
              <h1>
                Welcome back, Admin<span className="ov-hero-dot">!</span>
              </h1>
              <p>Here&apos;s what&apos;s happening with Panda Number today.</p>
              <div className="ov-hero-meta">
                <span>
                  <i className="ov-hero-pulse" aria-hidden="true" />
                  {onlineCount > 0
                    ? `${Math.round(onlineCount).toLocaleString("en-NG")} online now`
                    : "Syncing live data"}
                </span>
                <span>Updated {formatRelative(lastUpdated)}</span>
              </div>
            </div>
            <button type="button" onClick={load} disabled={isLoading}>
              <FiRefreshCw
                aria-hidden="true"
                className={isLoading ? "admin-spin" : undefined}
              />
              {isLoading ? "Refreshing" : "Refresh"}
            </button>
          </section>

          {/* KPI strip. Revenue replaces the old Webhook Events tile. */}
          <section className="admin-kpi-grid" aria-label="Key figures">
            <article className="admin-kpi-card" style={{ "--ov-i": 0 }}>
              <span className="admin-kpi-icon green">
                <FiCreditCard />
              </span>
              <div>
                <small>Total Revenue</small>
                <strong
                  className="ov-count"
                  aria-label={formatRevenue(revenue?.total)}
                >
                  {skeleton ? "—" : formatRevenue(Math.round(revenueCount * 100) / 100)}
                </strong>
              </div>
              <span className="admin-kpi-live">
                {skeleton
                  ? " "
                  : `${(revenue?.completedPurchases || 0).toLocaleString("en-NG")} paid orders`}
              </span>
            </article>

            <article className="admin-kpi-card" style={{ "--ov-i": 1 }}>
              <span className="admin-kpi-icon blue">
                <FiUsers />
              </span>
              <div>
                <small>Total Users</small>
                <strong
                  className="ov-count"
                  aria-label={(users?.total || 0).toLocaleString("en-NG")}
                >
                  {skeleton
                    ? "—"
                    : Math.round(usersCount).toLocaleString("en-NG")}
                </strong>
              </div>
              <span className="admin-kpi-live">Live accounts</span>
            </article>

            <article className="admin-kpi-card" style={{ "--ov-i": 2 }}>
              <span className="admin-kpi-icon purple">
                <FiWifi />
              </span>
              <div>
                <small>Online Users</small>
                <strong
                  className="ov-count"
                  aria-label={(users?.online || 0).toLocaleString("en-NG")}
                >
                  {skeleton
                    ? "—"
                    : Math.round(onlineCount).toLocaleString("en-NG")}
                </strong>
              </div>
              <span className="admin-kpi-live">
                {skeleton
                  ? " "
                  : `${(users?.offline || 0).toLocaleString("en-NG")} offline`}
              </span>
            </article>

            <article className="admin-kpi-card" style={{ "--ov-i": 3 }}>
              <span className="admin-kpi-icon orange">
                <FiShoppingBag />
              </span>
              <div>
                <small>Total Purchases</small>
                <strong
                  className="ov-count"
                  aria-label={(analytics?.purchases?.total || 0).toLocaleString(
                    "en-NG",
                  )}
                >
                  {skeleton
                    ? "—"
                    : Math.round(purchasesCount).toLocaleString("en-NG")}
                </strong>
              </div>
              <span className="admin-kpi-live">Completed orders</span>
            </article>

            <article className="admin-kpi-card" style={{ "--ov-i": 4 }}>
              <span className="admin-kpi-icon blue">
                <FiActivity />
              </span>
              <div>
                <small>Today&apos;s Purchases</small>
                <strong
                  className="ov-count"
                  aria-label={(analytics?.purchases?.today || 0).toLocaleString(
                    "en-NG",
                  )}
                >
                  {skeleton
                    ? "—"
                    : Math.round(todayCount).toLocaleString("en-NG")}
                </strong>
              </div>
              <span className="admin-kpi-live">
                {skeleton ? " " : `${formatNaira(revenue?.today || 0)} today`}
              </span>
            </article>
          </section>

          <section className="admin-overview-grid">
            <article
              className="admin-data-card admin-sales-card"
              style={{ "--ov-i": 5 }}
            >
              <div className="admin-card-heading">
                <div>
                  <span className="admin-card-title-icon">
                    <FiBarChart2 />
                  </span>
                  <h2>Revenue · last 14 days</h2>
                </div>
                <div className="ov-chart-summary">
                  <strong>{formatRevenue(windowTotal)}</strong>
                  <small>
                    {windowCount} completed order{windowCount === 1 ? "" : "s"}
                  </small>
                </div>
              </div>
              <RevenueChart series={series} isLoading={skeleton} />
            </article>

            <article
              className="admin-data-card admin-activity-card"
              style={{ "--ov-i": 6 }}
            >
              <div className="admin-card-heading">
                <div>
                  <span className="admin-card-title-icon">
                    <FiActivity />
                  </span>
                  <h2>Recent Sales</h2>
                </div>
                <span className="admin-live-dot">Live</span>
              </div>
              <div className="admin-activity-list ov-static">
                {skeleton ? (
                  <div className="ov-activity-skeleton" aria-hidden="true">
                    {[0, 1, 2, 3, 4].map((i) => (
                      <div
                        className="ov-skeleton-row"
                        key={i}
                        style={{ "--ov-i": i }}
                      >
                        <i className="ov-skeleton-avatar" />
                        <span>
                          <i style={{ width: "58%" }} />
                          <i style={{ width: "38%" }} />
                        </span>
                        <i style={{ width: 44 }} />
                      </div>
                    ))}
                  </div>
                ) : recent.length === 0 ? (
                  <p className="admin-empty-copy">No sales recorded yet.</p>
                ) : (
                  recent.slice(0, 6).map((sale) => (
                    <div className="admin-activity-row" key={sale.id}>
                      <span className="admin-person-avatar">
                        {(sale.customerName || "C").slice(0, 1).toUpperCase()}
                      </span>
                      <div>
                        <strong>{sale.customerName}</strong>
                        <small>
                          {sale.type} · {formatRelative(sale.createdAt)}
                        </small>
                      </div>
                      <span>{formatRevenue(sale.amount)}</span>
                    </div>
                  ))
                )}
              </div>
            </article>

            <article className="admin-balance-card" style={{ "--ov-i": 7 }}>
              <div className="ov-balance-glow" aria-hidden="true" />
              <span>Total wallet liabilities</span>
              <strong aria-label={formatNaira(analytics?.liabilities)}>
                {formatNaira(Math.round(liabilitiesCount))}
              </strong>
              <button type="button" onClick={() => navigate("/admin/payments")}>
                View records
              </button>
              <div className="admin-balance-art">
                <FiCreditCard />
              </div>
            </article>

            <article className="admin-actions-card" style={{ "--ov-i": 8 }}>
              <h2>Quick Actions</h2>
              <div>
                <button type="button" onClick={() => navigate("/admin/users")}>
                  <FiUsers />
                  <span>Manage Users</span>
                </button>
                <button type="button" onClick={load}>
                  <FiRefreshCw className={isLoading ? "admin-spin" : undefined} />
                  <span>Refresh Data</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/admin/transactions")}
                >
                  <FiBarChart2 />
                  <span>Transactions</span>
                </button>
              </div>
            </article>
          </section>

          <section className="admin-dashboard-table admin-data-card">
            <div className="admin-card-heading">
              <div>
                <span className="admin-card-title-icon">
                  <FiActivity />
                </span>
                <h2>Recent Transactions</h2>
              </div>
              <label className="admin-dashboard-search">
                <FiSearch aria-hidden="true" />
                <input
                  aria-label="Search transactions"
                  placeholder="Search customer or reference"
                  value={recentSearch}
                  onChange={(event) => setRecentSearch(event.target.value)}
                />
              </label>
            </div>
            {isLoading && !analytics ? (
              <p className="admin-empty-copy">Loading live records…</p>
            ) : filteredRecent.length === 0 ? (
              <p className="admin-empty-copy">
                {recent.length === 0
                  ? "No completed purchases have been recorded yet."
                  : "No transactions match that search."}
              </p>
            ) : (
              <div className="admin-dashboard-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>Reference</th>
                      <th>Type</th>
                      <th>Amount</th>
                      <th>Status</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRecent.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <strong>{item.customerName}</strong>
                          <small>{item.customerEmail || "No email"}</small>
                        </td>
                        <td>{item.reference}</td>
                        <td>{item.type}</td>
                        <td className="admin-amount">
                          {formatRevenue(item.amount)}
                        </td>
                        <td>
                          <StatusBadge value={item.status} />
                        </td>
                        <td>{formatDate(item.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <footer className="admin-dashboard-footer">
            <span>Panda Number · Admin console</span>
            <span>
              {lastUpdated
                ? `Last updated ${formatDate(lastUpdated)}`
                : "Waiting for live data"}
            </span>
          </footer>
        </>
      )}
    </div>
  );
}

export default AdminDashboard;
