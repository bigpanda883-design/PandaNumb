import { useEffect, useState } from "react";
import {
  FiActivity,
  FiAlertTriangle,
  FiFilter,
  FiLogIn,
  FiLogOut,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiShoppingBag,
  FiUserPlus,
  FiUsers,
} from "react-icons/fi";

import { fetchAdminActivityLogs } from "../../services/apiClient";
import useAsyncResource from "../../hooks/useAsyncResource";

import {
  EmptyState,
  ErrorState,
  LoadingState,
  StatCard,
} from "./adminUi";
import { formatDate, formatNumber } from "./format";
// Shared admin shell + primitives, then this page's own stylesheet.
import "../../CSS/dashboard/admin/admin.css";
import "../../CSS/dashboard/admin/AdminActivityLogs.css";

const PAGE_SIZE = 50;

/**
 * Grouped action presets.
 *
 * `prefix` matches `action LIKE 'prefix.%'`, which is how the whole category
 * (every login, every purchase) is filtered without listing each action id.
 * The explicit `action` entries filter one exact id, for the privileged admin
 * operations that operators look up by name.
 */
const ACTION_FILTERS = [
  { id: "", label: "All activity" },
  { prefix: "login", label: "Logins" },
  { prefix: "logout", label: "Logouts" },
  { prefix: "account.created", label: "Account creations" },
  { prefix: "purchase", label: "Purchases" },
  { action: "auth.login", label: "Administrator login" },
  { action: "auth.logout", label: "Administrator logout" },
  { action: "user.deleted", label: "Customer deleted" },
  { action: "user.deactivated", label: "Customer deactivated" },
  { action: "price.updated", label: "Price updated" },
  { action: "price.bulk_updated", label: "Bulk price update" },
  { action: "inventory.refreshed", label: "Inventory refreshed" },
  { action: "announcement.sent", label: "Announcement published" },
  { action: "support.replied", label: "Support reply sent" },
  { action: "profile.updated", label: "Profile updated" },
  { action: "security.session_revoked", label: "Session terminated" },
  { action: "security.password_changed", label: "Password changed" },
];

/** The icon + tone for one entry, decided from its action id. */
function describeAction(action) {
  const id = String(action || "");
  if (id.startsWith("login")) return { Icon: FiLogIn, tone: "green", kind: "Login" };
  if (id.startsWith("logout")) return { Icon: FiLogOut, tone: "blue", kind: "Logout" };
  if (id.startsWith("account.created"))
    return { Icon: FiUserPlus, tone: "purple", kind: "Account" };
  if (id.startsWith("purchase"))
    return { Icon: FiShoppingBag, tone: "orange", kind: "Purchase" };
  if (id.startsWith("support"))
    return { Icon: FiUsers, tone: "blue", kind: "Support" };
  if (id.startsWith("security") || id.startsWith("auth"))
    return { Icon: FiShield, tone: "red", kind: "Security" };
  if (id.startsWith("user."))
    return { Icon: FiUserPlus, tone: "purple", kind: "Account" };
  return { Icon: FiActivity, tone: "blue", kind: "Admin" };
}

function actorKindLabel(item) {
  if (item.actorType === "customer") return "Customer";
  if (item.actorType === "staff") return "Staff";
  return "Administrator";
}

function ActivityLogsPage() {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [filterId, setFilterId] = useState("");
  const [actorId, setActorId] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [offset, setOffset] = useState(0);

  const selected = ACTION_FILTERS.find(
    (entry) => (entry.action || entry.prefix || "") === filterId,
  );

  const { loading, error, data, refresh } = useAsyncResource(
    () =>
      fetchAdminActivityLogs({
        search: query,
        action: selected?.action || "",
        actionPrefix: selected?.prefix || "",
        actorId,
        status,
        from,
        to,
        limit: PAGE_SIZE,
        offset,
      }),
    [query, filterId, actorId, status, from, to, offset],
  );

  // Debounced search
  useEffect(() => {
    if (search === query) return;

    const timer = setTimeout(() => {
      setQuery(search);
    }, 300);

    return () => clearTimeout(timer);
  }, [search, query]);

  const resetFilters = () => {
    setSearch("");
    setQuery("");
    setFilterId("");
    setActorId("");
    setStatus("");
    setFrom("");
    setTo("");
    setOffset(0);
  };

  const items = data?.items || [];
  const stats = data?.stats;
  const total = data?.total || 0;

  const page = Math.floor(offset / PAGE_SIZE) + 1;
  const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);

  return (
    <div className="admin-page-body admin-activity-page">
      {/* Statistics */}
      <div className="admin-stat-grid">
        <StatCard
          icon={FiActivity}
          label="Total activity"
          value={formatNumber(stats?.total)}
        />

        <StatCard
          icon={FiLogIn}
          label="Logins recorded"
          value={formatNumber(stats?.logins)}
          tone="green"
        />

        <StatCard
          icon={FiShoppingBag}
          label="Purchases"
          value={formatNumber(stats?.purchases)}
          tone="orange"
        />

        <StatCard
          icon={FiUsers}
          label="Customer events"
          value={formatNumber(stats?.customer)}
          tone="purple"
        />

        <StatCard
          icon={FiAlertTriangle}
          label="Security events"
          value={formatNumber(stats?.security)}
          tone="red"
        />
      </div>

      {/* Activity history */}
      <section className="admin-panel">
        <header className="admin-panel-head">
          <div>
            <h2>Activity &amp; audit history</h2>
            <p>
              Who did what, and when. {formatNumber(total)} matching event
              {total === 1 ? "" : "s"}. No password, OTP, token or credential is
              ever recorded here.
            </p>
          </div>

          <div className="admin-panel-tools">
            <label className="admin-search">
              <FiSearch />

              <input
                value={search}
                onChange={(event) => {
                  setOffset(0);
                  setSearch(event.target.value);
                }}
                placeholder="Search user, action or reference"
                aria-label="Search activity logs"
              />
            </label>

            <button
              type="button"
              className="admin-ghost-button"
              onClick={refresh}
            >
              <FiRefreshCw />
              Refresh
            </button>
          </div>
        </header>

        {/* Filters */}
        <div className="admin-filter-grid is-logs">
          <label>
            <span>Account</span>

            <select
              value={actorId}
              onChange={(event) => {
                setOffset(0);
                setActorId(event.target.value);
              }}
            >
              <option value="">All accounts</option>

              {(data?.actors || []).map((actor) => (
                <option key={actor.id} value={actor.id}>
                  {actor.name} ({actor.count})
                </option>
              ))}
            </select>
          </label>

          <label>
            <span>Activity type</span>

            <select
              value={filterId}
              onChange={(event) => {
                setOffset(0);
                setFilterId(event.target.value);
              }}
            >
              {ACTION_FILTERS.map((entry) => (
                <option
                  key={entry.action || entry.prefix || "all"}
                  value={entry.action || entry.prefix || ""}
                >
                  {entry.label}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span>Status</span>

            <select
              value={status}
              onChange={(event) => {
                setOffset(0);
                setStatus(event.target.value);
              }}
            >
              <option value="">Any status</option>
              <option value="success">Success</option>
              <option value="warning">Warning</option>
              <option value="failed">Failed</option>
            </select>
          </label>

          <label>
            <span>From</span>

            <input
              type="date"
              value={from}
              onChange={(event) => {
                setOffset(0);
                setFrom(event.target.value);
              }}
            />
          </label>

          <label>
            <span>To</span>

            <input
              type="date"
              value={to}
              onChange={(event) => {
                setOffset(0);
                setTo(event.target.value);
              }}
            />
          </label>

          <button
            type="button"
            className="admin-ghost-button"
            onClick={resetFilters}
          >
            <FiFilter />
            Clear filters
          </button>
        </div>

        {/* Content */}
        {error ? (
          <ErrorState message={error} onRetry={refresh} />
        ) : loading && !data ? (
          <LoadingState label="Loading audit trail..." />
        ) : items.length === 0 ? (
          <EmptyState
            title="No activity matches this view"
            description="Logins, account creations, purchases and administrator actions appear here as they happen."
          />
        ) : (
          <>
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Activity</th>
                    <th>Application / record</th>
                    <th>Details</th>
                    <th>Date &amp; time</th>
                    <th>Status</th>
                  </tr>
                </thead>

                <tbody>
                  {items.map((item, index) => {
                    const { Icon, tone, kind } = describeAction(item.action);
                    return (
                      <tr
                        key={item.id || index}
                        className="admin-row-in"
                        style={{ "--row-index": index }}
                      >
                        <td>
                          <span className="admin-user-cell">
                            <span className={`admin-log-icon ${tone}`}>
                              <Icon />
                            </span>
                            <span>
                              <strong>{item.actorName || "System"}</strong>
                              <small>
                                {actorKindLabel(item)}
                                {item.actorId
                                  ? ` · ${String(item.actorId).slice(0, 8)}`
                                  : ""}
                              </small>
                            </span>
                          </span>
                        </td>

                        <td>
                          <strong>{item.actionLabel || kind}</strong>
                          <small>{item.action || "—"}</small>
                        </td>

                        <td>
                          {item.targetLabel || "—"}
                          {item.targetType ? <small>{item.targetType}</small> : null}
                        </td>

                        <td className="admin-log-detail">
                          {item.detail || "—"}
                        </td>

                        <td>{formatDate(item.createdAt)}</td>

                        <td>
                          <span
                            className={`admin-status-tag is-${item.status || "unknown"}`}
                          >
                            {item.status || "Unknown"}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="admin-pagination">
              <button
                type="button"
                className="admin-ghost-button"
                onClick={() => setOffset(Math.max(offset - PAGE_SIZE, 0))}
                disabled={offset === 0}
              >
                Previous
              </button>

              <span>
                Page {page} of {pages}
              </span>

              <button
                type="button"
                className="admin-ghost-button"
                onClick={() => setOffset(offset + PAGE_SIZE)}
                disabled={page >= pages}
              >
                Next
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export default ActivityLogsPage;
