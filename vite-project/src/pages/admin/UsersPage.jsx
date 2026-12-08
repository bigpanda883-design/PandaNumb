import { useEffect, useState } from "react";
import {
  FiArrowLeft,
  FiFilter,
  FiLogOut,
  FiRefreshCw,
  FiSearch,
  FiTrash2,
  FiUserCheck,
  FiUserX,
  FiUsers,
} from "react-icons/fi";
import { useNavigate, useLocation, useParams } from "react-router-dom";
import {
  deleteAdminUser,
  fetchAdminPresence,
  fetchAdminUser,
  fetchAdminUsers,
} from "../../services/apiClient";
import useAsyncResource from "../../hooks/useAsyncResource";
import {
  formatDate,
  formatNaira,
  formatRelative,
} from "./format";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  Notice,
  OnlineBadge,
  StatCard,
} from "./adminUi";
// Shared admin shell + primitives, then this page's own stylesheet.
import "../../CSS/dashboard/admin/admin.css";
import "../../CSS/dashboard/admin/AdminUsers.css";

const FILTERS = [
  { id: "", label: "All users" },
  { id: "online", label: "Online" },
  { id: "offline", label: "Offline" },
];

const POLL_MS = 30 * 1000;

const STAFF_ROLES = new Set([
  "super_admin",
  "admin",
  "finance_manager",
  "support_agent",
  "inventory_manager",
]);

/**
 * Confirmation dialog for removing one customer.
 *
 * Two distinct actions, because "I want them gone" and "I want their history
 * gone" are not the same thing:
 *   deactivate - end every session, keep the account and its records
 *   delete     - remove the account and its related rows (the server decides)
 * Neither can touch a staff account or the operator's own account; the button
 * is disabled up front and the server refuses regardless.
 */
function DeleteUserDialog({ user, onClose, onDone }) {
  const [mode, setMode] = useState("deactivate");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const isStaff = STAFF_ROLES.has(String(user.role || "").toLowerCase());
  const needsTyping = mode === "delete";
  const confirmed = !needsTyping || confirmText.trim().toUpperCase() === "DELETE";

  const run = async () => {
    if (!confirmed) return;
    setBusy(true);
    setError("");
    try {
      const result = await deleteAdminUser(user.id, { mode });
      onDone(result?.message || "Done.");
    } catch (actionError) {
      setError(actionError?.message || "The account could not be changed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isStaff ? "Protected account" : `Manage ${user.name || user.email}`}
      onClose={busy ? () => {} : onClose}
    >
      {isStaff ? (
        <Notice tone="error">
          Administrator and staff accounts are protected and cannot be removed
          here. Change the role first, then remove the customer account.
        </Notice>
      ) : (
        <>
          <div className="admin-danger-choice">
            <label className={`admin-choice${mode === "deactivate" ? " active" : ""}`}>
              <input
                type="radio"
                name="delete-mode"
                checked={mode === "deactivate"}
                onChange={() => setMode("deactivate")}
              />
              <FiLogOut /> <span>Deactivate (recommended)</span>
            </label>
            <p className="admin-muted-copy">
              Signs {user.name || "this customer"} out on every device and keeps
              the account, wallet history and purchases.
            </p>

            <label className={`admin-choice${mode === "delete" ? " active" : ""}`}>
              <input
                type="radio"
                name="delete-mode"
                checked={mode === "delete"}
                onChange={() => setMode("delete")}
              />
              <FiTrash2 /> <span>Delete permanently</span>
            </label>
            <p className="admin-muted-copy">
              Removes the account and its related records. This cannot be undone.
            </p>
          </div>

          {needsTyping ? (
            <label className="admin-field">
              <span>Type DELETE to confirm</span>
              <input
                value={confirmText}
                onChange={(event) => setConfirmText(event.target.value)}
                placeholder="DELETE"
                autoComplete="off"
              />
            </label>
          ) : null}

          {error ? <Notice tone="error">{error}</Notice> : null}

          <div className="admin-form-actions alt-confirm-actions">
            <button
              type="button"
              className="admin-ghost-button"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              type="button"
              className={`admin-action-button${mode === "delete" ? " danger" : ""}`}
              onClick={run}
              disabled={busy || !confirmed}
            >
              {busy
                ? "Working…"
                : mode === "delete"
                  ? "Delete user"
                  : "Deactivate user"}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

/**
 * Users Management.
 *
 * Online/Offline comes from the backend's presence rule: a live session that has
 * sent a browser heartbeat in the last two minutes. It is deliberately NOT the
 * account's active/verified state, so a registered but closed customer reads
 * Offline. The list re-polls so the column stays honest without a refresh.
 */
function UsersPage() {
  const { id } = useParams();

  if (id) return <UserDetail userId={id} />;
  return <UsersList />;
}

function UsersList() {
  const navigate = useNavigate();
  const location = useLocation();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [presence, setPresence] = useState("");
  const [deleting, setDeleting] = useState(null);
  // A deletion made from the detail screen redirects here with its result, so
  // the operator still sees confirmation after the page changes.
  const [notice, setNotice] = useState(
    location.state?.notice ? { tone: "success", message: location.state.notice } : null,
  );

  const { loading, error, data, refresh, reload } =
    useAsyncResource(async () => {
      const [users, summary] = await Promise.all([
        fetchAdminUsers({ search: query, presence, limit: 50, offset: 0 }),
        fetchAdminPresence(),
      ]);
      return { users, summary };
    }, [presence]);

  // Poll: presence changes without anyone touching this page.
  useEffect(() => {
    const timer = setInterval(reload, POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);

  // Debounced search - one request after typing stops.
  useEffect(() => {
    if (search === query) return;
    const timer = setTimeout(() => setQuery(search), 350);
    return () => clearTimeout(timer);
  }, [search, query]);

  const users = data?.users?.items || [];
  const total = data?.users?.total ?? 0;

  return (
    <div className="admin-page-body admin-users-page">
      {notice ? (
        <Notice tone={notice.tone} onClose={() => setNotice(null)}>
          {notice.message}
        </Notice>
      ) : null}
      <div className="admin-stat-grid">
        <StatCard icon={FiUsers} label="Total users" value={total} />
        <StatCard
          icon={FiUserCheck}
          label="Online now"
          value={data?.summary?.online ?? "—"}
          hint="Heartbeat within 2 minutes"
          tone="green"
        />
        <StatCard
          icon={FiUserX}
          label="Offline"
          value={data?.summary?.offline ?? "—"}
          hint="No recent heartbeat"
          tone="red"
        />
        <StatCard
          icon={FiRefreshCw}
          label="Live status"
          value="Auto"
          hint="Refreshes every 30 seconds"
          tone="purple"
        />
      </div>

      <section
        className="admin-panel admin-enter"
        style={{ "--enter-delay": "60ms" }}
      >
        <header className="admin-panel-head">
          <div>
            <h2>Customers</h2>
            <p>
              {total} account{total === 1 ? "" : "s"}
              {presence ? ` · ${presence} only` : ""}
            </p>
          </div>
          <div className="admin-panel-tools">
            <label className="admin-search">
              <FiSearch />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search name, email or phone"
                aria-label="Search users"
              />
            </label>
            <button
              type="button"
              className={`admin-ghost-button${loading ? " is-busy" : ""}`}
              onClick={refresh}
              disabled={loading}
            >
              <FiRefreshCw className={loading ? "admin-spin" : ""} /> Refresh
            </button>
          </div>
        </header>

        <div className="admin-filter-row">
          <span className="admin-filter-label">
            <FiFilter /> Status
          </span>
          {FILTERS.map((filter) => (
            <button
              key={filter.id || "all"}
              type="button"
              className={`admin-chip${presence === filter.id ? " active" : ""}`}
              onClick={() => setPresence(filter.id)}
            >
              {filter.label}
            </button>
          ))}
        </div>

        {error ? (
          <ErrorState message={error} onRetry={refresh} />
        ) : loading && !data ? (
          <LoadingState label="Loading customers…" />
        ) : users.length === 0 ? (
          <EmptyState
            title="No customers match this view"
            description="Clear the search or switch the status filter."
          />
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Phone</th>
                  <th>Wallet</th>
                  <th>Role</th>
                  <th>Online status</th>
                  <th>Joined</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {users.map((user, index) => (
                  <tr
                    key={user.id}
                    className="admin-row-in"
                    style={{ "--row-index": index }}
                  >
                    <td>
                      <span className="admin-user-cell">
                        <span className="admin-avatar-sm">
                          {(user.name || "?").charAt(0).toUpperCase()}
                        </span>
                        <span>
                          <strong>{user.name}</strong>
                          <small>{user.email}</small>
                        </span>
                      </span>
                    </td>
                    <td>{user.phone || "Not reported"}</td>
                    <td className="admin-amount">
                      {formatNaira(user.walletBalance)}
                    </td>
                    <td>
                      <span className="admin-role-tag">{user.role}</span>
                    </td>
                    <td>
                      <OnlineBadge online={user.online} />
                      <small className="admin-presence-seen">
                        {user.lastSeenAt
                          ? `Seen ${formatRelative(user.lastSeenAt)}`
                          : "Never signed in"}
                      </small>
                    </td>
                    <td>{formatDate(user.createdAt)}</td>
                    <td>
                      <span className="admin-row-actions">
                        <button
                          type="button"
                          className="admin-link-button"
                          onClick={() => navigate(`/admin/users/${user.id}`)}
                        >
                          View details
                        </button>
                        <button
                          type="button"
                          className="admin-delete-button"
                          aria-label={`Delete ${user.name}`}
                          title={
                            STAFF_ROLES.has(String(user.role || "").toLowerCase())
                              ? "Staff accounts are protected"
                              : "Deactivate or delete this account"
                          }
                          disabled={STAFF_ROLES.has(
                            String(user.role || "").toLowerCase(),
                          )}
                          onClick={() => setDeleting(user)}
                        >
                          <FiTrash2 />
                        </button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {deleting ? (
        <DeleteUserDialog
          user={deleting}
          onClose={() => setDeleting(null)}
          onDone={(message) => {
            setDeleting(null);
            setNotice({ tone: "success", message });
            reload();
          }}
        />
      ) : null}
    </div>
  );
}

function UserDetail({ userId }) {
  const navigate = useNavigate();
  const {
    loading,
    error,
    data: user,
  } = useAsyncResource(() => fetchAdminUser(userId), [userId]);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState(null);

  const stats = [
    { label: "Wallet balance", value: formatNaira(user?.walletBalance) },
    { label: "Numbers purchased", value: user?.numbers?.length ?? 0 },
    { label: "Transactions", value: user?.transactions?.length ?? 0 },
    { label: "Deposits", value: user?.deposits?.length ?? 0 },
  ];

  return (
    <div className="admin-page-body admin-users-page">
      {notice ? (
        <Notice tone={notice.tone} onClose={() => setNotice(null)}>
          {notice.message}
        </Notice>
      ) : null}
      <button
        type="button"
        className="admin-back-button"
        onClick={() => navigate("/admin/users")}
      >
        <FiArrowLeft /> Back to users
      </button>

      {error ? (
        <ErrorState message={error} onRetry={() => navigate("/admin/users")} />
      ) : loading || !user ? (
        <LoadingState label="Loading customer…" />
      ) : (
        <>
          <section className="admin-panel">
            <header className="admin-panel-head">
              <div className="admin-user-cell is-large">
                <span className="admin-avatar-lg">
                  {(user.fullName || user.name || "?").charAt(0).toUpperCase()}
                </span>
                <span>
                  <h2>{user.fullName || user.name}</h2>
                  <p>{user.email}</p>
                </span>
              </div>
              <div className="admin-user-status-actions">
                <OnlineBadge online={user.online} />
                <button
                  type="button"
                  className="admin-delete-user-btn"
                  disabled={STAFF_ROLES.has(
                    String(user.role || "").toLowerCase(),
                  )}
                  title={
                    STAFF_ROLES.has(String(user.role || "").toLowerCase())
                      ? "Administrator accounts are protected from deletion"
                      : "Deactivate or delete this account"
                  }
                  onClick={() => setDeleting(true)}
                >
                  <FiTrash2 /> Delete user
                </button>
              </div>
            </header>
            <dl className="admin-detail-list">
              <div>
                <dt>Phone</dt>
                <dd>{user.phone || "Not reported"}</dd>
              </div>
              <div>
                <dt>Role</dt>
                <dd>{user.role}</dd>
              </div>
              <div>
                <dt>Last seen</dt>
                <dd>
                  {user.lastSeenAt
                    ? formatRelative(user.lastSeenAt)
                    : "Never signed in"}
                </dd>
              </div>
              <div>
                <dt>Joined</dt>
                <dd>{formatDate(user.createdAt)}</dd>
              </div>
              <div>
                <dt>Email verified</dt>
                <dd>{user.emailVerified ? "Yes" : "No"}</dd>
              </div>
            </dl>
          </section>

          <div className="admin-stat-grid">
            {stats.map((stat, index) => (
              <article
                className="admin-stat-card admin-enter"
                key={stat.label}
                style={{ "--enter-delay": `${80 + index * 40}ms` }}
              >
                <div>
                  <small>{stat.label}</small>
                  <strong>{stat.value}</strong>
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      {deleting && user ? (
        <DeleteUserDialog
          user={user}
          onClose={() => setDeleting(false)}
          onDone={(message) => {
            setDeleting(false);
            // A deleted account has no detail page to stay on.
            navigate("/admin/users", {
              state: { notice: message },
              replace: true,
            });
          }}
        />
      ) : null}
    </div>
  );
}

export default UsersPage;
