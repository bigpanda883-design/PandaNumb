/**
 * Admin - provider marketplace (Yankee Verify accounts + Telegram)
 *
 * Lives INSIDE the existing admin Active Logs page, below the local product
 * management. It reads the provider's real catalogue and order records:
 *
 *   - Accounts     : provider services, their IDs, groups, prices and stock
 *   - Telegram     : provider categories, split into numbers vs wholesale/open
 *   - My orders    : every Panda Number customer order placed via the provider
 *   - Provider log : the provider's own account history (admin only)
 *
 * Prices are READ-ONLY here on purpose: the provider's price already includes
 * the website markup, so the frontend must not be able to alter it, and the
 * provider key never reaches this page.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FiAlertCircle,
  FiCheckCircle,
  FiClock,
  FiGlobe,
  FiLoader,
  FiPackage,
  FiRefreshCw,
  FiSearch,
  FiX,
} from "react-icons/fi";
import {
  fetchAdminMarketOrders,
  fetchAdminProviderOrders,
  fetchAdminProviderServices,
  fetchAdminProviderTelegram,
  fetchAdminProviderCatalogue,
  saveAdminProviderProduct,
} from "../../services/apiClient";
import { formatDate, formatNaira, formatNumber } from "./format";
import { EmptyState, ErrorState, LoadingState, StatCard } from "./adminUi";

const TABS = [
  { id: "catalogue", label: "Marketplace products" },
  { id: "accounts", label: "Provider accounts" },
  { id: "telegram", label: "Provider Telegram" },
  { id: "orders", label: "Customer orders" },
  { id: "provider-log", label: "Provider order log" },
];

const STATUS_TONE = {
  completed: "is-available",
  processing: "is-low",
  pending: "is-low",
  failed: "is-out",
  cancelled: "is-disabled",
  refunded: "is-disabled",
};

function StatusTag({ status, label }) {
  return (
    <span
      className={`admin-status-tag ${STATUS_TONE[status] || "is-disabled"}`}
    >
      {label || status}
    </span>
  );
}

function useProviderResource(loader, deps) {
  const [state, setState] = useState({ loading: true, error: "", data: null });
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(
    async (signal) => {
      setState((current) => ({ ...current, loading: true }));
      try {
        const data = await loader(signal);
        if (signal?.aborted) return;
        setState({ loading: false, error: "", data });
      } catch (error) {
        if (signal?.aborted || error?.name === "AbortError") return;
        setState({
          loading: false,
          error: error?.message || "This data could not be loaded.",
          data: null,
        });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    deps,
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load, reloadKey]);

  return { ...state, refresh: () => setReloadKey((value) => value + 1) };
}

function AccountsTable({ data }) {
  const [query, setQuery] = useState("");
  const services = data?.services || [];
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return services;
    return services.filter((service) =>
      `${service.name} ${service.group} ${service.id}`
        .toLowerCase()
        .includes(q),
    );
  }, [services, query]);

  return (
    <section className="admin-panel">
      <header className="admin-panel-head">
        <div>
          <h2>Provider account services</h2>
          <p>
            Live prices and stock from the provider. Prices are set by the
            provider and cannot be edited here.
          </p>
        </div>
        <div className="admin-panel-tools">
          <label className="admin-search">
            <FiSearch />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search service or ID"
              aria-label="Search provider services"
            />
          </label>
        </div>
      </header>

      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Service ID</th>
              <th>Name</th>
              <th>Group</th>
              <th>Price</th>
              <th>Qty range</th>
              <th>Stock</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((service) => (
              <tr key={service.id}>
                <td>
                  <code>{service.id}</code>
                </td>
                <td>{service.name}</td>
                <td>{service.group}</td>
                <td>{formatNaira(service.price)}</td>
                <td>
                  {service.min}–{service.max}
                </td>
                <td>
                  <StatusTag
                    status={service.availability}
                    label={`${formatNumber(service.stock)} in stock`}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="admin-table-footnote">
        Showing {formatNumber(rows.length)} of {formatNumber(services.length)}{" "}
        service(s).
      </p>
    </section>
  );
}

function CatalogueTable({ data, onSaved }) {
  const [busyId, setBusyId] = useState("");
  const [notice, setNotice] = useState("");
  const accounts = data?.accounts?.services || [];
  const telegram = data?.telegram?.categories || [];
  const rows = [
    ...accounts.map((item) => ({ ...item, kind: "account", name: item.name })),
    ...telegram.map((item) => ({
      ...item,
      kind: "telegram",
      name: item.label,
      providerPrice: item.providerPrice ?? item.price,
      stock: item.available,
    })),
  ];

  const save = async (row, patch) => {
    setBusyId(`${row.kind}:${row.id}`);
    setNotice("");
    try {
      await saveAdminProviderProduct({
        kind: row.kind,
        id: row.id,
        enabled: patch.enabled,
        price: patch.price,
      });
      setNotice(`${row.name} updated.`);
      onSaved();
    } catch (error) {
      setNotice(error?.message || "The product could not be updated.");
    } finally {
      setBusyId("");
    }
  };

  return (
    <section className="admin-panel">
      <header className="admin-panel-head">
        <div>
          <h2>Yankee Verify marketplace products</h2>
          <p>
            Provider prices are live and read-only. Switch a product off to hide
            it in the customer marketplace.
          </p>
        </div>
      </header>
      {notice ? <p className="admin-table-footnote">{notice}</p> : null}
      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Product</th>
              <th>Family</th>
              <th>Provider price</th>
              <th>Selling price</th>
              <th>Stock</th>
              <th>Visibility</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const key = `${row.kind}:${row.id}`;
              return (
                <tr key={key}>
                  <td>
                    <strong>{row.name}</strong>
                    <small><code>{row.id}</code></small>
                  </td>
                  <td>{row.kind === "account" ? "Account" : "Telegram"}</td>
                  <td>{formatNaira(row.providerPrice)}</td>
                  <td>{formatNaira(row.price)}</td>
                  <td>{formatNumber(row.stock)}</td>
                  <td>
                    <span className={`admin-status-tag ${row.enabled ? "is-available" : "is-disabled"}`}>
                      {row.enabled ? "Visible" : "Hidden"}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="admin-ghost-button"
                      disabled={busyId === key}
                      onClick={() =>
                        save(row, {
                          enabled: !row.enabled,
                          price: row.price,
                        })
                      }
                    >
                      {row.enabled ? "Hide" : "Show"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length === 0 ? (
        <p className="admin-table-footnote">No provider products returned.</p>
      ) : null}
    </section>
  );
}

function TelegramTable({ data }) {
  const categories = data?.categories || [];
  return (
    <section className="admin-panel">
      <header className="admin-panel-head">
        <div>
          <h2>Provider Telegram products</h2>
          <p>
            Telegram numbers and wholesale/open Telegram accounts are separate
            products with their own category IDs. Unknown labels are shown
            verbatim instead of being merged into numbers.
          </p>
        </div>
      </header>
      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Category ID</th>
              <th>Label</th>
              <th>Product type</th>
              <th>Country</th>
              <th>Price</th>
              <th>Available</th>
            </tr>
          </thead>
          <tbody>
            {categories.map((category) => (
              <tr key={category.id}>
                <td>
                  <code>{category.id}</code>
                </td>
                <td>{category.label}</td>
                <td>
                  <span
                    className={`admin-status-tag ${
                      category.product === "wholesale"
                        ? "is-low"
                        : "is-available"
                    }`}
                  >
                    {category.productLabel}
                  </span>
                </td>
                <td>{category.countryCode || "—"}</td>
                <td>{formatNaira(category.price)}</td>
                <td>{formatNumber(category.available)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function OrdersTable({
  search,
  onSearch,
  kind,
  onKind,
  status,
  onStatus,
  data,
}) {
  const items = data?.items || [];
  return (
    <section className="admin-panel">
      <header className="admin-panel-head">
        <div>
          <h2>Customer marketplace orders</h2>
          <p>Every order placed through the provider, with its real status.</p>
        </div>
        <div className="admin-panel-tools">
          <label className="admin-search">
            <FiSearch />
            <input
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              placeholder="Search reference, provider ID or buyer"
              aria-label="Search marketplace orders"
            />
          </label>
          <select
            className="alt-select"
            value={kind}
            onChange={(event) => onKind(event.target.value)}
            aria-label="Filter by product family"
          >
            <option value="">All products</option>
            <option value="account">Accounts</option>
            <option value="telegram">Telegram</option>
          </select>
          <select
            className="alt-select"
            value={status}
            onChange={(event) => onStatus(event.target.value)}
            aria-label="Filter by order status"
          >
            <option value="">All statuses</option>
            <option value="completed">Completed</option>
            <option value="processing">Processing</option>
            <option value="pending">Pending</option>
            <option value="failed">Failed</option>
            <option value="cancelled">Cancelled</option>
            <option value="refunded">Refunded</option>
          </select>
        </div>
      </header>

      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Reference</th>
              <th>Product</th>
              <th>Family</th>
              <th>Provider order</th>
              <th>Buyer</th>
              <th>Amount</th>
              <th>Status</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            {items.map((order) => (
              <tr key={order.id}>
                <td>
                  <code>{order.reference}</code>
                </td>
                <td title={order.productGroup}>{order.productName}</td>
                <td>{order.kindLabel}</td>
                <td>
                  <code>{order.providerOrderId || "—"}</code>
                </td>
                <td>{order.buyerEmail || order.buyerName}</td>
                <td>{formatNaira(order.amount)}</td>
                <td>
                  <StatusTag status={order.status} label={order.statusLabel} />
                </td>
                <td>{formatDate(order.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {items.length === 0 ? (
        <p className="admin-table-footnote">No orders match these filters.</p>
      ) : null}
    </section>
  );
}

function ProviderLogTable({ data }) {
  const orders = (data?.orders || []).map((order, index) => ({
    key: `${order.kind}-${order.providerOrderId || order.order_id || index}-${index}`,
    ...order,
  }));
  return (
    <section className="admin-panel">
      <header className="admin-panel-head">
        <div>
          <h2>Provider order log</h2>
          <p>
            The provider&apos;s own order history for this API account. This can
            include orders that were not placed from Panda Number, so it is for
            inspection only.
          </p>
        </div>
      </header>
      {orders.length === 0 ? (
        <EmptyState
          title="No provider orders"
          description="The provider has not returned any orders for this account yet."
        />
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Provider order</th>
                <th>Family</th>
                <th>Status</th>
                <th>Raw record</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.key}>
                  <td>
                    <code>
                      {order.providerOrderId ||
                        order.order_id ||
                        order.id ||
                        "—"}
                    </code>
                  </td>
                  <td>{order.kind === "telegram" ? "Telegram" : "Account"}</td>
                  <td>
                    <StatusTag
                      status={order.normalisedStatus || "processing"}
                      label={order.status || "UNKNOWN"}
                    />
                  </td>
                  <td>
                    <details className="alt-raw">
                      <summary>View</summary>
                      <pre>{JSON.stringify(order, null, 2)}</pre>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function AdminProviderMarketplace() {
  const [tab, setTab] = useState("catalogue");
  const [orderSearch, setOrderSearch] = useState("");
  const [orderQuery, setOrderQuery] = useState("");
  const [orderKind, setOrderKind] = useState("");
  const [orderStatus, setOrderStatus] = useState("");

  const services = useProviderResource(
    (signal) => fetchAdminProviderServices({ signal }),
    [],
  );
  const telegram = useProviderResource(
    (signal) => fetchAdminProviderTelegram({ signal }),
    [],
  );
  const catalogue = useProviderResource(
    (signal) => fetchAdminProviderCatalogue({ signal }),
    [],
  );
  const orders = useProviderResource(
    (signal) =>
      fetchAdminMarketOrders({
        search: orderQuery,
        kind: orderKind,
        status: orderStatus,
        limit: 100,
        signal,
      }),
    [orderQuery, orderKind, orderStatus],
  );
  const providerLog = useProviderResource(
    (signal) => fetchAdminProviderOrders({ signal }),
    [],
  );

  useEffect(() => {
    if (orderSearch === orderQuery) return undefined;
    const timer = setTimeout(() => setOrderQuery(orderSearch.trim()), 350);
    return () => clearTimeout(timer);
  }, [orderSearch, orderQuery]);

  const active = {
    catalogue,
    accounts: services,
    telegram,
    orders,
    "provider-log": providerLog,
  }[tab];

  const refreshAll = () => {
    catalogue.refresh();
    services.refresh();
    telegram.refresh();
    orders.refresh();
    providerLog.refresh();
  };

  return (
    <div className="admin-provider-block">
      <div className="admin-stat-grid alt-stat-grid">
        <StatCard
          icon={FiPackage}
          label="Provider services"
          value={formatNumber(services.data?.services?.length || 0)}
          hint="Account products on sale"
          tone="blue"
        />
        <StatCard
          icon={FiGlobe}
          label="Telegram products"
          value={formatNumber(telegram.data?.categories?.length || 0)}
          hint="Numbers + wholesale/open accounts"
          tone="purple"
        />
        <StatCard
          icon={FiCheckCircle}
          label="Completed orders"
          value={formatNumber(orders.data?.summary?.completed || 0)}
          hint={`${formatNaira(orders.data?.summary?.revenue || 0)} revenue`}
          tone="green"
        />
        <StatCard
          icon={FiClock}
          label="Processing orders"
          value={formatNumber(orders.data?.summary?.processing || 0)}
          hint={`${formatNumber(orders.data?.summary?.failed || 0)} failed · ${formatNumber(
            orders.data?.summary?.refunded || 0,
          )} refunded`}
          tone="amber"
        />
      </div>

      <div className="admin-panel">
        <header className="admin-panel-head">
          <div>
            <h2>Provider marketplace</h2>
            <p>
              Products and orders are read from the provider API. Use Refresh to
              pull the latest prices, stock and order statuses.
            </p>
          </div>
          <div className="admin-panel-tools">
            <button
              type="button"
              className="admin-ghost-button"
              onClick={refreshAll}
              disabled={active?.loading}
            >
              <FiRefreshCw className={active?.loading ? "admin-spin" : ""} />{" "}
              Refresh
            </button>
          </div>
        </header>

        <div className="alt-tabs" role="tablist">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={tab === entry.id}
              className={`alt-tab${tab === entry.id ? " is-active" : ""}`}
              onClick={() => setTab(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>

        {active?.error ? (
          <ErrorState message={active.error} onRetry={active.refresh} />
        ) : active?.loading && !active?.data ? (
          <LoadingState label="Loading provider data…" />
        ) : tab === "catalogue" ? (
          <CatalogueTable
            data={active?.data}
            onSaved={catalogue.refresh}
          />
        ) : tab === "accounts" ? (
          <AccountsTable data={active?.data} />
        ) : tab === "telegram" ? (
          <TelegramTable data={active?.data} />
        ) : tab === "orders" ? (
          <OrdersTable
            search={orderSearch}
            onSearch={setOrderSearch}
            kind={orderKind}
            onKind={setOrderKind}
            status={orderStatus}
            onStatus={setOrderStatus}
            data={active?.data}
          />
        ) : (
          <ProviderLogTable data={active?.data} />
        )}
      </div>
    </div>
  );
}
