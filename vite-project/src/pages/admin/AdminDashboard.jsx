/**
 * Admin Dashboard - Overview.
 *
 * This is the approved Overview design, preserved as-is. It moved here from
 * AdminPayments.jsx so the sidebar/header live once in AdminLayout and the
 * mobile-drawer/theme logic is not duplicated per page. It is reachable at
 * /admin/dashboard and owns exactly one stylesheet: AdminDashboard.css
 * (every selector is scoped to `.admin-dashboard-page`).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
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
} from "react-icons/fi";
import { useNavigate } from "react-router-dom";
import {
  fetchAdminDeposits,
  fetchAdminPaymentSummary,
  fetchAdminStatus,
  fetchAdminVirtualAccounts,
  fetchAdminWebhooks,
} from "../../services/apiClient";
import { formatDate, formatNaira, formatRelative } from "./format";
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
 */
function useCountUp(value, duration = 900) {
  const target = Number(value) || 0;
  const [display, setDisplay] = useState(() =>
    prefersReducedMotion() ? target : 0,
  );
  const fromRef = useRef(0);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setDisplay(target);
      fromRef.current = target;
      return undefined;
    }
    const from = fromRef.current;
    const delta = target - from;
    if (delta === 0) {
      setDisplay(target);
      return undefined;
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

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Last 7 days (today included) of CREDITED deposits, as bars for the chart.
 * `bars` is empty while loading, which the chart renders as a skeleton.
 */
function buildDailySeries(deposits, count = 7) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const buckets = Array.from({ length: count }, (_, i) => {
    const day = new Date(today);
    day.setDate(today.getDate() - (count - 1 - i));
    return {
      key: day.toISOString().slice(0, 10),
      label: WEEKDAYS[day.getDay()],
      day: day.getDate(),
      amount: 0,
      count: 0,
    };
  });
  const byKey = new Map(buckets.map((bucket) => [bucket.key, bucket]));
  deposits.forEach((deposit) => {
    const created = new Date(deposit.createdAt || 0);
    if (Number.isNaN(created.getTime())) return;
    const bucket = byKey.get(created.toISOString().slice(0, 10));
    if (!bucket) return;
    bucket.amount += Number(deposit.amount || 0);
    bucket.count += 1;
  });
  const peak = Math.max(...buckets.map((bucket) => bucket.amount), 0);
  return { buckets, peak: peak || 1, hasData: peak > 0 };
}

/** One bar of the Deposit Overview chart: grows from the baseline on mount. */
function ChartBar({ bucket, peak, index, showAmount, format }) {
  const [hovered, setHovered] = useState(false);
  const ratio = bucket.amount / peak;
  const height = bucket.amount === 0 ? 0 : Math.max(9, ratio * 100);
  return (
    <button
      type="button"
      className={`ov-bar${hovered ? " is-hovered" : ""}${
        bucket.amount === 0 ? " is-empty" : ""
      }`}
      style={{ "--bar-index": index, "--bar-height": `${height}%` }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      aria-label={`${bucket.label} ${bucket.day}: ${
        bucket.count
      } deposits, ${format(bucket.amount)}`}
    >
      <span className="ov-bar-track">
        <span className="ov-bar-fill" />
        <span className="ov-bar-cap" />
      </span>
      <span className="ov-bar-tip" role="presentation">
        <strong>{format(bucket.amount)}</strong>
        <small>{showAmount}</small>
      </span>
    </button>
  );
}

function StatusBadge({ value }) {
  const status = String(value || "Unknown").toUpperCase();
  const tone =
    status === "CREDITED" || status === "SUCCESS" || status === "ACTIVE"
      ? "success"
      : status === "PENDING" || status === "RECEIVED"
        ? "pending"
        : status === "FAILED" || status === "ERROR"
          ? "danger"
          : "neutral";
  return <span className={`admin-status-pill ${tone}`}>{status}</span>;
}

function AdminDashboard() {
  const navigate = useNavigate();
  const [accounts, setAccounts] = useState([]);
  const [deposits, setDeposits] = useState([]);
  const [webhooks, setWebhooks] = useState([]);
  const [totals, setTotals] = useState({
    users: 0,
    accounts: 0,
    deposits: 0,
    webhooks: 0,
  });
  const [summary, setSummary] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [hasAccess, setHasAccess] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);

  const [fetchedAt, setFetchedAt] = useState(null);
  const isFirstLoad = !fetchedAt;

  const load = useCallback(async () => {
    setIsLoading(true);
    setError("");
    try {
      await fetchAdminStatus();
      setHasAccess(true);
      const [accountPage, depositPage, webhookPage, paymentSummary] =
        await Promise.all([
          fetchAdminVirtualAccounts({ limit: 25, offset: 0 }),
          fetchAdminDeposits({ limit: 100, offset: 0 }),
          fetchAdminWebhooks({ limit: 25, offset: 0 }),
          fetchAdminPaymentSummary(),
        ]);
      setAccounts(accountPage.items || []);
      setDeposits(depositPage.items || []);
      setWebhooks(webhookPage.items || []);
      setSummary(paymentSummary || null);
      setTotals({
        users: Number(paymentSummary?.wallets?.users || 0),
        accounts: Number(accountPage.total || 0),
        deposits: Number(depositPage.total || 0),
        webhooks: Number(
          paymentSummary?.webhooks?.total || webhookPage.total || 0,
        ),
      });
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

  useEffect(() => {
    load();
  }, [load]);

  const creditedDeposits = deposits.filter(
    (deposit) => String(deposit.status).toUpperCase() === "CREDITED",
  );
  const creditedTotal = creditedDeposits.reduce(
    (sum, deposit) => sum + Number(deposit.amount || 0),
    0,
  );

  const { buckets, peak, hasData } = buildDailySeries(deposits);
  const peakLabel = buckets.reduce(
    (best, bucket) => (bucket.amount > best.amount ? bucket : best),
    buckets[0],
  );
  const weekTotal = buckets.reduce((sum, bucket) => sum + bucket.amount, 0);
  const weekCount = buckets.reduce((sum, bucket) => sum + bucket.count, 0);

  // Animated figures for the KPI cards and the liabilities card.
  const showTrend = fetchedAt !== null;
  const usersCount = useCountUp(showTrend ? totals.users : 0);
  const purchasesCount = useCountUp(showTrend ? totals.accounts : 0);
  const depositsCount = useCountUp(
    showTrend ? (summary?.deposits?.creditedTotal ?? creditedTotal) : 0,
  );
  const webhooksCount = useCountUp(showTrend ? totals.webhooks : 0);
  const liabilitiesCount = useCountUp(
    showTrend ? (summary?.wallets?.liabilities ?? creditedTotal) : 0,
  );

  // Live activity ticker: the rows keep moving on their own so the Overview
  // feels alive. CSS owns the cadence (see the `.ov-ticker` rules) and pauses
  // automatically on hover, focus and reduced-motion. Each track renders twice
  // so the loop is seamless; row numbers are decorative, hence aria-hidden.
  const tickerRef = useRef(null);
  useLayoutEffect(() => {
    const track = tickerRef.current?.querySelector(".ov-ticker-track");
    if (track) track.style.setProperty("--ov-ticker-count", deposits.length);
  }, [deposits]);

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
          <p>
            Sign in with an account approved in the server&apos;s{" "}
            <code>ADMIN_EMAILS</code> setting.
          </p>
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
                  {usersCount > 0
                    ? `${Math.round(usersCount).toLocaleString("en-NG")} live accounts`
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

          <section className="admin-kpi-grid" aria-label="Payment overview">
            <article className="admin-kpi-card" style={{ "--ov-i": 0 }}>
              <span className="admin-kpi-icon blue">
                <FiUsers />
              </span>
              <div>
                <small>Total Users</small>
                <strong
                  className="ov-count"
                  aria-label={totals.users.toLocaleString("en-NG")}
                >
                  {skeleton
                    ? "\u2014"
                    : Math.round(usersCount).toLocaleString("en-NG")}
                </strong>
              </div>
              <span className="admin-kpi-live">Live accounts</span>
            </article>
            <article className="admin-kpi-card" style={{ "--ov-i": 1 }}>
              <span className="admin-kpi-icon green">
                <FiShoppingBag />
              </span>
              <div>
                <small>Total Purchases</small>
                <strong
                  className="ov-count"
                  aria-label={totals.accounts.toLocaleString("en-NG")}
                >
                  {skeleton
                    ? "\u2014"
                    : Math.round(purchasesCount).toLocaleString("en-NG")}
                </strong>
              </div>
              <span className="admin-kpi-live">Recorded</span>
            </article>
            <article className="admin-kpi-card" style={{ "--ov-i": 2 }}>
              <span className="admin-kpi-icon purple">
                <FiCreditCard />
              </span>
              <div>
                <small>Confirmed Deposits</small>
                <strong
                  className="ov-count"
                  aria-label={formatNaira(
                    summary?.deposits?.creditedTotal ?? creditedTotal,
                  )}
                >
                  {skeleton
                    ? "\u2014"
                    : formatNaira(
                        Math.round(
                          summary?.deposits?.creditedTotal ?? depositsCount,
                        ),
                      )}
                </strong>
              </div>
              <span className="admin-kpi-live">
                {summary ? `${summary.deposits.credited} credited` : "Credited"}
              </span>
            </article>
            <article className="admin-kpi-card" style={{ "--ov-i": 3 }}>
              <span className="admin-kpi-icon orange">
                <FiActivity />
              </span>
              <div>
                <small>Webhook Events</small>
                <strong
                  className="ov-count"
                  aria-label={totals.webhooks.toLocaleString("en-NG")}
                >
                  {skeleton
                    ? "\u2014"
                    : Math.round(webhooksCount).toLocaleString("en-NG")}
                </strong>
              </div>
              <span className="admin-kpi-live">Live provider events</span>
            </article>
          </section>

          <section className="admin-overview-grid">
            <article
              className="admin-data-card admin-sales-card"
              style={{ "--ov-i": 4 }}
            >
              <div className="admin-card-heading">
                <div>
                  <span className="admin-card-title-icon">
                    <FiBarChart2 />
                  </span>
                  <h2>Deposit Overview</h2>
                </div>
                <div className="ov-chart-summary">
                  <strong>{formatNaira(weekTotal)}</strong>
                  <small>
                    {weekCount} credited · last 7 days
                  </small>
                </div>
              </div>

              {skeleton ? (
                <div className="ov-chart-skeleton" aria-hidden="true">
                  {[42, 66, 30, 78, 52, 88, 60].map((h, i) => (
                    <i key={i} style={{ "--h": `${h}%`, "--d": `${i * 70}ms` }} />
                  ))}
                </div>
              ) : (
                <div
                  className="admin-chart ov-chart"
                  aria-label="Credited deposits over the last 7 days"
                >
                  <div className="admin-chart-grid" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </div>
                  {!hasData && (
                    <p className="ov-chart-empty">
                      No credited deposits in the last 7 days
                    </p>
                  )}
                  <div className="ov-bars">
                    {buckets.map((bucket, index) => (
                      <ChartBar
                        key={bucket.key}
                        bucket={bucket}
                        peak={peak}
                        index={index}
                        showAmount={`${bucket.label} ${bucket.day} · ${formatNaira(bucket.amount)}`}
                        format={formatNaira}
                      />
                    ))}
                  </div>
                  <div className="ov-bars-axis" aria-hidden="true">
                    {buckets.map((bucket, index) => (
                      <span
                        key={bucket.key}
                        className={
                          bucket.key === peakLabel?.key ? "is-peak" : undefined
                        }
                        style={{ "--ov-i": index }}
                      >
                        <b>{bucket.label}</b>
                        <small>{bucket.day}</small>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </article>

            <article
              className="admin-data-card admin-activity-card"
              style={{ "--ov-i": 5 }}
            >
              <div className="admin-card-heading">
                <div>
                  <span className="admin-card-title-icon">
                    <FiUsers />
                  </span>
                  <h2>Recent Deposits</h2>
                </div>
                <span className="admin-live-dot">Live</span>
              </div>
              <div className="admin-activity-list ov-ticker" ref={tickerRef}>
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
                ) : deposits.length === 0 ? (
                  <p className="admin-empty-copy">No deposit activity yet.</p>
                ) : (
                  <div
                    className="ov-ticker-track"
                    style={{ "--ov-ticker-duration": `${Math.max(
                      18,
                      deposits.length * 3.4,
                    )}s` }}
                  >
                    {[0, 1].map((pass) => (
                      <div
                        className="ov-ticker-group"
                        key={pass}
                        aria-hidden={pass === 1 ? "true" : undefined}
                      >
                        {deposits.slice(0, 8).map((deposit) => (
                          <div
                            className="admin-activity-row"
                            key={`${pass}-${deposit.id}`}
                          >
                            <span className="admin-person-avatar">
                              {(deposit.userName || "C")
                                .slice(0, 1)
                                .toUpperCase()}
                            </span>
                            <div>
                              <strong>{deposit.userName || "Customer"}</strong>
                              <small>
                                {deposit.status || "Deposit"} via{" "}
                                {deposit.provider || "Payment"}
                              </small>
                            </div>
                            <span>{formatNaira(deposit.amount)}</span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </article>

            <article className="admin-balance-card" style={{ "--ov-i": 6 }}>
              <div className="ov-balance-glow" aria-hidden="true" />
              <span>Total wallet liabilities</span>
              <strong aria-label={formatNaira(
                summary?.wallets?.liabilities ?? creditedTotal,
              )}>
                {formatNaira(Math.round(liabilitiesCount))}
              </strong>
              <button type="button" onClick={() => navigate("/admin/payments")}>
                View records
              </button>
              <div className="admin-balance-art">
                <FiCreditCard />
              </div>
            </article>

            <article className="admin-actions-card" style={{ "--ov-i": 7 }}>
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
                  <span>View Reports</span>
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
                  placeholder="Search records"
                />
              </label>
            </div>
            {isLoading ? (
              <p className="admin-empty-copy">Loading live records…</p>
            ) : deposits.length === 0 ? (
              <p className="admin-empty-copy">
                No deposit transactions have been recorded.
              </p>
            ) : (
              <div className="admin-dashboard-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>Reference</th>
                      <th>Amount</th>
                      <th>Status</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deposits.slice(0, 8).map((deposit) => (
                      <tr key={deposit.id}>
                        <td>
                          <strong>{deposit.userName || "Customer"}</strong>
                          <small>{deposit.userEmail || "No email"}</small>
                        </td>
                        <td>
                          {deposit.txRef ||
                            deposit.transactionId ||
                            "Not reported"}
                        </td>
                        <td>
                          {formatNaira(deposit.amount)}{" "}
                          <small>{deposit.currency || "NGN"}</small>
                        </td>
                        <td>
                          <StatusBadge value={deposit.status} />
                        </td>
                        <td>{formatDate(deposit.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {accounts.length > 0 && (
            <section className="admin-dashboard-table admin-data-card">
              <div className="admin-card-heading">
                <div>
                  <span className="admin-card-title-icon">
                    <FiCreditCard />
                  </span>
                  <h2>Virtual Accounts</h2>
                </div>
                <span className="admin-dashboard-total">
                  {totals.accounts} total
                </span>
              </div>
              <div className="admin-dashboard-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>Account</th>
                      <th>Bank</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {accounts.slice(0, 6).map((account) => (
                      <tr key={account.id}>
                        <td>
                          <strong>{account.userName || "Customer"}</strong>
                          <small>{account.userEmail}</small>
                        </td>
                        <td>{account.accountNumber || "Not reported"}</td>
                        <td>
                          {account.bankName ||
                            account.provider ||
                            "Not reported"}
                        </td>
                        <td>
                          <StatusBadge value={account.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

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
