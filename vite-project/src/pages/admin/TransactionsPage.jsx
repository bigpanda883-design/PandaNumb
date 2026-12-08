/**
 * Transactions - /admin/transactions
 *
 * Every wallet movement (a customer purchase or a confirmed deposit) from the
 * append-only ledger, so the figures here always match what the money actually
 * did. Search, type and date filters run on top of the real records; the row
 * expands into a detail panel with the reference, amount, method and status.
 */
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  FiActivity,
  FiArrowDownLeft,
  FiArrowUpRight,
  FiChevronDown,
  FiRefreshCw,
  FiSearch,
  FiX,
} from "react-icons/fi";
import { fetchAdminTransactions } from "../../services/apiClient";
import { formatDate, formatNaira, formatNumber, formatRevenue } from "./format";
import { EmptyState, ErrorState, LoadingState, StatCard } from "./adminUi";
import "../../CSS/dashboard/admin/admin.css";
import "../../CSS/dashboard/admin/AdminTransactions.css";

const TYPE_FILTERS = [
  { id: "", label: "All types" },
  { id: "credit", label: "Credits (deposits)" },
  { id: "debit", label: "Debits (purchases)" },
];

const PAGE_SIZE = 50;

function directionOf(item) {
  return String(item.type || "").toLowerCase() === "credit"
    ? "credit"
    : "debit";
}

function StatusTag({ status }) {
  const tone =
    String(status).toUpperCase() === "COMPLETED" ? "is-success" : "is-info";
  return (
    <span className={`admin-status-tag ${tone}`}>
      {String(status || "").toUpperCase() || "—"}
    </span>
  );
}

function TransactionDetail({ item, onClose }) {
  const direction = directionOf(item);
  return (
    <div className="txn-detail" role="region" aria-label="Transaction details">
      <dl>
        <div>
          <dt>Reference</dt>
          <dd>
            <code>{item.reference}</code>
          </dd>
        </div>
        <div>
          <dt>Customer</dt>
          <dd>
            {item.customerName || "Customer"}
            <small>{item.customerEmail || "No email on file"}</small>
          </dd>
        </div>
        <div>
          <dt>Amount</dt>
          <dd className={direction === "credit" ? "is-credit" : "is-debit"}>
            {direction === "credit" ? "+" : "−"}
            {formatRevenue(item.amount)}
          </dd>
        </div>
        <div>
          <dt>Type</dt>
          <dd>{item.category || item.type}</dd>
        </div>
        <div>
          <dt>Payment method</dt>
          <dd>{item.paymentMethod || "Wallet balance"}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <StatusTag status={item.status} />
          </dd>
        </div>
        <div>
          <dt>Date</dt>
          <dd>{formatDate(item.createdAt)}</dd>
        </div>
        <div>
          <dt>Balance after</dt>
          <dd>{formatNaira(item.balanceAfter)}</dd>
        </div>
        <div className="is-wide">
          <dt>Description</dt>
          <dd>{item.description || item.title || "—"}</dd>
        </div>
      </dl>
      <button type="button" className="admin-ghost-button" onClick={onClose}>
        <FiX /> Close
      </button>
    </div>
  );
}

function TransactionsPage() {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const requestRef = useRef(0);

  // Search is sent to the server so it covers the whole ledger, not the page.
  useEffect(() => {
    if (search === query) return undefined;
    const timer = setTimeout(() => setQuery(search.trim()), 320);
    return () => clearTimeout(timer);
  }, [search, query]);

  useEffect(() => {
    const id = requestRef.current + 1;
    requestRef.current = id;
    Promise.resolve()
      .then(() => setLoading(true))
      .then(() => fetchAdminTransactions({ search: query, limit: PAGE_SIZE }))
      .then((payload) => {
        if (requestRef.current !== id) return;
        setData(payload);
        setError("");
      })
      .catch((loadError) => {
        if (requestRef.current !== id) return;
        setError(loadError?.message || "Transactions could not be loaded.");
      })
      .finally(() => {
        if (requestRef.current === id) setLoading(false);
      });
  }, [query, reloadKey]);

  const items = useMemo(() => data?.items || [], [data]);
  const total = data?.total ?? items.length;

  const visible = useMemo(
    () => (type ? items.filter((item) => directionOf(item) === type) : items),
    [items, type],
  );

  const credited = items
    .filter((item) => directionOf(item) === "credit")
    .reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const debited = items
    .filter((item) => directionOf(item) === "debit")
    .reduce((sum, item) => sum + Number(item.amount || 0), 0);

  const refresh = useCallback(() => setReloadKey((value) => value + 1), []);

  return (
    <div className="admin-page-body admin-transactions-page">
      <div className="admin-stat-grid">
        <StatCard
          icon={FiActivity}
          label="Transactions"
          value={formatNumber(total)}
        />
        <StatCard
          icon={FiArrowDownLeft}
          label="Credits (latest page)"
          value={formatNaira(credited)}
          tone="green"
        />
        <StatCard
          icon={FiArrowUpRight}
          label="Debits (latest page)"
          value={formatNaira(debited)}
          tone="red"
        />
        <StatCard
          icon={FiActivity}
          label="Showing"
          value={formatNumber(items.length)}
          hint="Most recent wallet movements"
          tone="purple"
        />
      </div>

      <section className="admin-panel">
        <header className="admin-panel-head">
          <div>
            <h2>Transactions</h2>
            <p>{formatNumber(total)} wallet transaction(s) recorded.</p>
          </div>
          <div className="admin-panel-tools">
            <label className="admin-search">
              <FiSearch />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search reference, customer or type"
                aria-label="Search transactions"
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

        <div
          className="admin-filter-row"
          role="group"
          aria-label="Transaction type"
        >
          {TYPE_FILTERS.map((filter) => (
            <button
              key={filter.id || "all"}
              type="button"
              className={`admin-chip${type === filter.id ? " active" : ""}`}
              aria-pressed={type === filter.id}
              onClick={() => setType(filter.id)}
            >
              {filter.label}
            </button>
          ))}
        </div>

        {error ? (
          <ErrorState message={error} onRetry={refresh} />
        ) : loading && !data ? (
          <LoadingState label="Loading transactions…" />
        ) : visible.length === 0 ? (
          <EmptyState
            title={
              items.length
                ? "No transactions match this filter"
                : "No transactions yet"
            }
            description={
              items.length
                ? "Switch the type filter or clear the search."
                : "Wallet credits and debits appear here as customers fund and spend."
            }
          />
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Transaction ref</th>
                  <th>Customer</th>
                  <th>Type</th>
                  <th>Amount (₦)</th>
                  <th>Method</th>
                  <th>Status</th>
                  <th>Date</th>
                  <th aria-label="Details" />
                </tr>
              </thead>
              <tbody>
                {visible.map((item, index) => {
                  const direction = directionOf(item);
                  const open = openId === item.id;
                  return (
                    <Fragment key={item.id}>
                      <tr
                        className={`admin-row-in${open ? " is-open" : ""}`}
                        style={{ "--row-index": index }}
                        onClick={() => setOpenId(open ? "" : item.id)}
                      >
                        <td>
                          <strong className="txn-ref">{item.reference}</strong>
                          <small>{item.title}</small>
                        </td>
                        <td>
                          <strong>{item.customerName || "Customer"}</strong>
                          <small>{item.customerEmail}</small>
                        </td>
                        <td>
                          <span className={`admin-type-tag is-${direction}`}>
                            {item.category || item.type}
                          </span>
                        </td>
                        <td className={`admin-amount is-${direction}`}>
                          {direction === "credit" ? "+" : "−"}
                          {formatRevenue(item.amount)}
                        </td>
                        <td>{item.paymentMethod || "Wallet"}</td>
                        <td>
                          <StatusTag status={item.status} />
                        </td>
                        <td>{formatDate(item.createdAt)}</td>
                        <td>
                          <button
                            type="button"
                            className="txn-expand"
                            aria-expanded={open}
                            aria-label={open ? "Hide details" : "Show details"}
                            onClick={(event) => {
                              event.stopPropagation();
                              setOpenId(open ? "" : item.id);
                            }}
                          >
                            <FiChevronDown />
                          </button>
                        </td>
                      </tr>
                      {open ? (
                        <tr className="txn-detail-row">
                          <td colSpan={8}>
                            <TransactionDetail
                              item={item}
                              onClose={() => setOpenId("")}
                            />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

/** A `<tr>` pair inside one <tbody>: React needs a key on the shared element. */

export default TransactionsPage;
