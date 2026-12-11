/**
 * Active Logs - /admin/active-logs
 *
 * The admin side of the Active Logs marketplace. The administrator defines what
 * is sold (name, category, image, description, price, status) and uploads the
 * deliverable access details; buyers can then purchase one unit with their
 * wallet.
 *
 * NOTHING here invents stock or revenue. Every figure is an aggregate the server
 * derives from `marketplace_products`, `marketplace_stock` and
 * `marketplace_purchases`, so editing a product price can never make the summary
 * disagree with what was actually charged.
 *
 * Styling: admin/admin.css (shared shell + primitives) and
 * admin/AdminActiveLogs.css (scoped to `.admin-activelogs-page`).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  FiAlertTriangle,
  FiBox,
  FiCheckCircle,
  FiClock,
  FiDollarSign,
  FiEdit2,
  FiEye,
  FiEyeOff,
  FiImage,
  FiPackage,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiShoppingCart,
  FiTag,
  FiTrash2,
  FiUploadCloud,
  FiX,
  FiZap,
} from "react-icons/fi";
import {
  addAdminMarketplaceStock,
  deleteAdminMarketplaceProduct,
  fetchAdminMarketplaceProducts,
  fetchAdminMarketplacePurchases,
  fetchMarketplaceCategories,
  saveAdminMarketplaceProduct,
} from "../../services/apiClient";
import useAsyncResource from "../../hooks/useAsyncResource";
import AdminProviderMarketplace from "./AdminProviderMarketplace";
import { formatDate, formatNaira, formatNumber } from "./format";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  Notice,
  StatCard,
} from "./adminUi";
import "../../CSS/dashboard/admin/admin.css";
import "../../CSS/dashboard/admin/AdminActiveLogs.css";

const MAX_IMAGE_BYTES = 1_000_000; // the server rejects anything over ~1 MB

/** Availability -> the badge the design system already understands. */
const AVAILABILITY = {
  available: { label: "Available", tone: "is-available" },
  low_stock: { label: "Low stock", tone: "is-low" },
  out_of_stock: { label: "Out of stock", tone: "is-out" },
  disabled: { label: "Disabled", tone: "is-disabled" },
};

function AvailabilityBadge({ availability }) {
  const meta = AVAILABILITY[availability] || AVAILABILITY.disabled;
  return <span className={`admin-status-tag ${meta.tone}`}>{meta.label}</span>;
}

/** Below this many units left, the card calls it out next to the stock figure. */
const LOW_STOCK_AT = 5;

/**
 * One catalogue card.
 *
 * A compact tile was used before: the status badge floated over the image and
 * the "out of stock" / broken-unit warnings overlapped each other on narrow
 * cards, and two products with different description lengths made the grid rows
 * uneven. Here the status sits in a normal header row beside the category, the
 * image is a fixed 56px thumbnail, and the body is clamped so every card in a
 * row is the same height.
 */
function ProductCard({
  product,
  categories,
  index,
  busy,
  onEdit,
  onDelete,
  onToggleStatus,
}) {
  const lowStock =
    product.availability === "low_stock" ||
    (product.availability === "available" &&
      Number(product.stock) <= LOW_STOCK_AT);

  return (
    <article
      className={`alt-product-card admin-row-in${product.status === "disabled" ? " is-disabled" : ""}`}
      style={{ "--row-index": index }}
    >
      <header className="alt-product-card-head">
        <div className="alt-product-thumb">
          <img
            src={product.imageUrl || undefined}
            alt=""
            loading="lazy"
            data-broken={product.imageUrl ? undefined : "true"}
            onError={(event) => {
              event.currentTarget.dataset.broken = "true";
            }}
          />
          {product.imageUrl ? null : (
            <span className="alt-product-fallback">
              <FiImage />
            </span>
          )}
        </div>
        <div className="alt-product-identity">
          <span className="alt-product-cat">
            {categoryLabel(categories, product.category)}
          </span>
          <h3 title={product.name}>{product.name}</h3>
        </div>
        <AvailabilityBadge availability={product.availability} />
      </header>

      <p className="alt-product-desc">{product.description}</p>

      {product.status === "active" ? (
        <div className="alt-product-price-row">
          <div className="alt-product-price">
            <strong>{formatNaira(product.price)}</strong>
            {Number(product.compareAtPrice) > Number(product.price) ? (
              <s>{formatNaira(product.compareAtPrice)}</s>
            ) : null}
          </div>
          {product.featured ? (
            <span className="alt-product-flag">
              <FiZap /> Featured
            </span>
          ) : null}
        </div>
      ) : null}

      <dl className="alt-product-stats">
        <div className="alt-stat-box">
          <dt>Stock</dt>
          <dd className={lowStock ? "is-low" : product.stock === 0 ? "is-out" : ""}>
            {formatNumber(product.stock)}
          </dd>
        </div>
        <div className="alt-stat-box">
          <dt>Sold</dt>
          <dd>{formatNumber(product.soldCount)}</dd>
        </div>
        <div className="alt-stat-box">
          <dt>Revenue</dt>
          <dd>{formatNaira(product.revenue)}</dd>
        </div>
      </dl>

      {!product.secretsHealthy ? (
        <p className="alt-product-broken">
          <FiAlertTriangle /> {product.brokenStock} unit(s) cannot be read and
          will not be sold.
        </p>
      ) : null}

      <footer className="alt-product-actions">
        <button
          type="button"
          className="admin-ghost-button"
          onClick={() => onEdit(product)}
        >
          <FiEdit2 /> Edit
        </button>
        <button
          type="button"
          className="admin-ghost-button"
          onClick={() => onToggleStatus(product)}
          disabled={busy}
          title={
            product.status === "active"
              ? "Hide this product from buyers"
              : "Show this product to buyers"
          }
        >
          {product.status === "active" ? <FiEyeOff /> : <FiEye />}
          {product.status === "active" ? "Disable" : "Enable"}
        </button>
        <button
          type="button"
          className="admin-link-button danger"
          onClick={() => onDelete(product)}
        >
          <FiTrash2 /> Delete
        </button>
      </footer>
    </article>
  );
}

function StatusFilterChips({ value, onChange }) {
  const options = [
    { id: "", label: "All" },
    { id: "available", label: "Available" },
    { id: "low_stock", label: "Low stock" },
    { id: "out_of_stock", label: "Out of stock" },
    { id: "disabled", label: "Disabled" },
  ];
  return (
    <div className="admin-filter-row" role="group" aria-label="Product status">
      <span className="admin-filter-label">
        <FiTag /> Status
      </span>
      {options.map((option) => (
        <button
          key={option.id || "all"}
          type="button"
          className={`admin-chip${value === option.id ? " active" : ""}`}
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/* ----------------------------------------------------------- product form */

const EMPTY_FORM = {
  name: "",
  category: "",
  imageUrl: "",
  description: "",
  price: "",
  stock: "",
  accessDetails: "",
  status: "active",
};

/**
 * The add/edit dialog.
 *
 * Validation mirrors the server's rules (so a mistake is explained before a
 * round-trip) but the SERVER remains the authority - its error is shown verbatim
 * when it refuses something the browser let through.
 */
function ProductForm({
  categories,
  initial,
  onClose,
  onSaved,
  onAddStock,
  onSave,
}) {
  const [form, setForm] = useState(() => ({
    ...EMPTY_FORM,
    ...(initial
      ? {
          name: initial.name,
          category: initial.category,
          imageUrl: initial.imageUrl,
          description: initial.description,
          price: initial.price,
          status: initial.status,
        }
      : {}),
  }));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState("");
  const fileRef = useRef(null);

  const isEdit = Boolean(initial);

  const setField = (key, value) => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) =>
      current[key] ? { ...current, [key]: "" } : current,
    );
  };

  const handleImage = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp|gif|svg\+xml)$/.test(file.type)) {
      setErrors((current) => ({
        ...current,
        imageUrl: "Choose a PNG, JPG, WEBP, GIF or SVG image.",
      }));
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setErrors((current) => ({
        ...current,
        imageUrl: "That image is over 1 MB. Please use a smaller one.",
      }));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setField("imageUrl", String(reader.result || ""));
      setErrors((current) => ({ ...current, imageUrl: "" }));
    };
    reader.onerror = () =>
      setErrors((current) => ({
        ...current,
        imageUrl: "That image could not be read. Try another file.",
      }));
    reader.readAsDataURL(file);
  };

  const validate = () => {
    const found = {};
    if (!form.name.trim()) found.name = "Product name is required.";
    else if (form.name.trim().length > 120)
      found.name = "Keep the name under 120 characters.";
    if (!form.category) found.category = "Choose a category.";
    if (!form.description.trim())
      found.description = "A product description is required.";
    else if (form.description.trim().length > 4000)
      found.description = "Keep the description under 4000 characters.";
    const price = Number(form.price);
    if (!form.price || !Number.isFinite(price) || price <= 0)
      found.price = "Enter a selling price above ₦0.";
    else if (price > 100_000_000) found.price = "That price is too high.";

    if (!isEdit) {
      const lines = form.accessDetails
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      if (lines.length === 0)
        found.accessDetails =
          "Add the access details a buyer receives (one per line).";
      else if (form.stock) {
        const stock = Number(form.stock);
        if (!Number.isInteger(stock) || stock < 0)
          found.stock = "Stock must be a whole number, 0 or more.";
        else if (stock !== lines.length)
          found.stock = `You entered ${stock} but listed ${lines.length} access detail line(s). They must match.`;
      }
    } else if (form.stock) {
      const stock = Number(form.stock);
      if (!Number.isInteger(stock) || stock < 0)
        found.stock = "Stock must be a whole number, 0 or more.";
    }
    return found;
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setServerError("");
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) return;

    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        category: form.category,
        imageUrl: form.imageUrl,
        description: form.description.trim(),
        price: Number(form.price),
        status: form.status,
      };
      if (!isEdit) {
        payload.accessDetails = form.accessDetails;
        payload.stock = Number(form.stock || 0);
      }
      const result = await onSave(
        isEdit ? { ...payload, id: initial.id } : payload,
      );
      const product = result?.product;

      // Stock typed on EDIT is added as new units (a product's stock is always
      // the count of deliverable units the server holds).
      if (isEdit && form.stock && product) {
        await onAddStock(product.id, form.stock, form.accessDetails);
      }
      onSaved(
        isEdit
          ? `"${payload.name}" was updated.`
          : `"${payload.name}" was created with ${payload.stock || 0} unit(s).`,
      );
    } catch (error) {
      setServerError(error?.message || "This product could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={isEdit ? "Edit product" : "Add a new product"}
      onClose={onClose}
      wide
    >
      <form className="admin-form" onSubmit={handleSubmit} noValidate>
        {serverError ? <Notice tone="error">{serverError}</Notice> : null}

        <div className="admin-fieldset alt-form-grid">
          <label className="admin-field">
            <span>Product name *</span>
            <input
              value={form.name}
              onChange={(event) => setField("name", event.target.value)}
              placeholder="e.g. WhatsApp USA aged account"
              maxLength={120}
              aria-invalid={Boolean(errors.name)}
            />
            {errors.name ? (
              <small className="admin-field-error">{errors.name}</small>
            ) : null}
          </label>

          <label className="admin-field">
            <span>Application / category *</span>
            <select
              value={form.category}
              onChange={(event) => setField("category", event.target.value)}
              aria-invalid={Boolean(errors.category)}
            >
              <option value="">Select a category</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.label}
                </option>
              ))}
            </select>
            {errors.category ? (
              <small className="admin-field-error">{errors.category}</small>
            ) : null}
          </label>

          <label className="admin-field">
            <span>Selling price (NGN) *</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={form.price}
              onChange={(event) => setField("price", event.target.value)}
              placeholder="0.00"
              aria-invalid={Boolean(errors.price)}
            />
            {errors.price ? (
              <small className="admin-field-error">{errors.price}</small>
            ) : null}
          </label>

          <label className="admin-field">
            <span>{isEdit ? "Add stock (units)" : "Stock quantity"}</span>
            <input
              type="number"
              inputMode="numeric"
              min="0"
              step="1"
              value={form.stock}
              onChange={(event) => setField("stock", event.target.value)}
              placeholder={
                isEdit ? "Units to add (optional)" : "Matches access lines"
              }
              aria-invalid={Boolean(errors.stock)}
            />
            {errors.stock ? (
              <small className="admin-field-error">{errors.stock}</small>
            ) : (
              <small className="admin-field-hint">
                {isEdit
                  ? `Current stock: ${initial.stock}. Adding units increases it.`
                  : "Stock is the number of access-detail lines below."}
              </small>
            )}
          </label>

          <label className="admin-field">
            <span>Product status</span>
            <select
              value={form.status}
              onChange={(event) => setField("status", event.target.value)}
            >
              <option value="active">Active (visible in marketplace)</option>
              <option value="disabled">Disabled (hidden from buyers)</option>
            </select>
          </label>

          <div className="admin-field">
            <span>Product image or icon</span>
            <div className="alt-image-picker">
              {form.imageUrl ? (
                <div className="alt-image-preview">
                  <img src={form.imageUrl} alt="" />
                  <button
                    type="button"
                    className="alt-image-remove"
                    aria-label="Remove image"
                    onClick={() => setField("imageUrl", "")}
                  >
                    <FiX />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="alt-image-drop"
                  onClick={() => fileRef.current?.click()}
                >
                  <FiUploadCloud />
                  <span>Upload image</span>
                </button>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                onChange={handleImage}
                hidden
              />
              {form.imageUrl ? (
                <button
                  type="button"
                  className="admin-ghost-button"
                  onClick={() => fileRef.current?.click()}
                >
                  <FiImage /> Replace
                </button>
              ) : null}
            </div>
            {errors.imageUrl ? (
              <small className="admin-field-error">{errors.imageUrl}</small>
            ) : null}
          </div>
        </div>

        <label className="admin-field">
          <span>Product description *</span>
          <textarea
            value={form.description}
            onChange={(event) => setField("description", event.target.value)}
            placeholder="What the buyer receives, what is included, and anything they should know."
            maxLength={4000}
            rows={4}
            aria-invalid={Boolean(errors.description)}
          />
          <small className="admin-field-hint">
            {form.description.length}/4000 characters
          </small>
          {errors.description ? (
            <small className="admin-field-error">{errors.description}</small>
          ) : null}
        </label>

        <label className="admin-field">
          <span>
            Access details — one deliverable unit per line{" "}
            {isEdit ? "(new units only)" : "*"}
          </span>
          <textarea
            value={form.accessDetails}
            onChange={(event) => setField("accessDetails", event.target.value)}
            placeholder={
              "One unit per line, e.g.\nGmail: buyer@example.com | recovery code: XXXXXX\nGmail: another@example.com | recovery code: YYYYYY"
            }
            rows={4}
            aria-invalid={Boolean(errors.accessDetails)}
          />
          <small className="admin-field-hint">
            Encrypted at rest. Each line is sold once and is only ever shown to
            the buyer who owns it. Do not paste OTPs, session cookies or
            third-party credentials.
          </small>
          {errors.accessDetails ? (
            <small className="admin-field-error">{errors.accessDetails}</small>
          ) : null}
        </label>

        <div className="admin-form-actions">
          <button
            type="button"
            className="admin-ghost-button"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="admin-action-button"
            disabled={saving}
          >
            {saving ? "Saving…" : isEdit ? "Save changes" : "Create product"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* --------------------------------------------------------------- history */

function PurchaseHistory({ search, onSearch, data, loading, error, onReload }) {
  const items = data?.items || [];
  return (
    <section className="admin-panel alt-history-panel">
      <header className="admin-panel-head">
        <div>
          <h2>Purchase history</h2>
          <p>
            {data?.total
              ? `${formatNumber(data.total)} sale(s) recorded.`
              : "Every successful marketplace purchase appears here."}
          </p>
        </div>
        <div className="admin-panel-tools">
          <label className="admin-search">
            <FiSearch />
            <input
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              placeholder="Search reference, product or buyer"
              aria-label="Search purchase history"
            />
          </label>
          <button
            type="button"
            className="admin-ghost-button"
            onClick={onReload}
            disabled={loading}
          >
            <FiRefreshCw className={loading ? "admin-spin" : ""} /> Refresh
          </button>
        </div>
      </header>

      {error ? (
        <ErrorState message={error} onRetry={onReload} />
      ) : loading && !data ? (
        <LoadingState label="Loading purchase history…" />
      ) : items.length === 0 ? (
        <EmptyState
          title="No purchases yet"
          description="When a customer buys a product with their wallet it is recorded here."
          icon={FiShoppingCart}
        />
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Product</th>
                <th>Buyer</th>
                <th>Amount</th>
                <th>Delivery</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, index) => (
                <tr
                  key={item.id}
                  className="admin-row-in"
                  style={{ "--row-index": index }}
                >
                  <td>
                    <strong>{item.reference}</strong>
                  </td>
                  <td>
                    <strong>{item.productName}</strong>
                    <small>{item.category}</small>
                  </td>
                  <td>
                    <strong>{item.buyerName}</strong>
                    <small>{item.buyerEmail}</small>
                  </td>
                  <td className="admin-amount">{formatNaira(item.amount)}</td>
                  <td>
                    <span className="admin-status-tag is-delivered">
                      {item.deliveryStatus}
                    </span>
                  </td>
                  <td>{formatDate(item.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------- page */

function ActiveLogsPage() {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [historyQuery, setHistoryQuery] = useState("");
  const [categories, setCategories] = useState([]);
  const [formOpen, setFormOpen] = useState(null); // { initial }
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const { loading, error, data, refresh, reload } = useAsyncResource(
    () => fetchAdminMarketplaceProducts({ search: query, category, status }),
    [query, category, status],
  );

  const history = useAsyncResource(
    () => fetchAdminMarketplacePurchases({ search: historyQuery, limit: 50 }),
    [historyQuery],
  );

  // Categories are a fixed server list; load once for the form and the filter.
  useEffect(() => {
    const controller = new AbortController();
    fetchMarketplaceCategories({ signal: controller.signal })
      .then((payload) => setCategories(payload?.categories || []))
      .catch((loadError) => {
        if (loadError?.name === "AbortError") return;
        setNotice({
          tone: "error",
          message:
            loadError?.message || "Could not load the product categories.",
        });
      });
    return () => controller.abort();
  }, []);

  // Debounced text search - one request after typing stops.
  useEffect(() => {
    if (search === query) return undefined;
    const timer = setTimeout(() => setQuery(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search, query]);

  useEffect(() => {
    if (historySearch === historyQuery) return undefined;
    const timer = setTimeout(() => setHistoryQuery(historySearch.trim()), 350);
    return () => clearTimeout(timer);
  }, [historySearch, historyQuery]);

  const handleSave = useCallback(
    (payload) => saveAdminMarketplaceProduct(payload),
    [],
  );

  const handleAddStock = useCallback((id, stock, accessDetails) => {
    // Extra units can only be added when access details were supplied.
    if (!accessDetails || !accessDetails.trim()) {
      throw new Error(
        "To add stock, list the new access details (one per line).",
      );
    }
    const lines = accessDetails
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (Number(stock) !== lines.length) {
      throw new Error(
        `You asked to add ${stock} unit(s) but listed ${lines.length} access detail line(s).`,
      );
    }
    return addAdminMarketplaceStock(id, accessDetails);
  }, []);

  const handleSaved = async (message) => {
    setFormOpen(null);
    setNotice({ tone: "success", message });
    await Promise.all([reload(), history.reload()]);
  };

  // A sold product cannot be erased (its purchase history is a customer
  // record), so "disable" is the everyday way to pull one off the shelf.
  const handleToggleStatus = async (product) => {
    setBusy(true);
    try {
      const next = product.status === "active" ? "disabled" : "active";
      await saveAdminMarketplaceProduct({
        id: product.id,
        name: product.name,
        category: product.category,
        imageUrl: product.imageUrl,
        description: product.description,
        price: product.price,
        status: next,
      });
      setNotice({
        tone: "success",
        message:
          next === "active"
            ? `"${product.name}" is now visible to buyers.`
            : `"${product.name}" was disabled and hidden from buyers.`,
      });
      await reload();
    } catch (toggleError) {
      setNotice({
        tone: "error",
        message: toggleError?.message || "This product could not be updated.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      const result = await deleteAdminMarketplaceProduct(deleting.id);
      setNotice({
        tone: result.removed ? "success" : "error",
        message: result.message || "The product was updated.",
      });
      setDeleting(null);
      await reload();
    } catch (deleteError) {
      setNotice({
        tone: "error",
        message: deleteError?.message || "This product could not be deleted.",
      });
    } finally {
      setBusy(false);
    }
  };

  const items = data?.items || [];
  const summary = data?.summary || {};

  return (
    <div className="admin-page-body admin-activelogs-page">
      {notice ? (
        <Notice tone={notice.tone} onClose={() => setNotice(null)}>
          {notice.message}
        </Notice>
      ) : null}

      {/* B — product inventory cards */}
      <div className="admin-stat-grid alt-stat-grid">
        <StatCard
          icon={FiPackage}
          label="Total products"
          value={formatNumber(summary.totalProducts)}
          hint={`${formatNumber(summary.disabledProducts)} disabled`}
        />
        <StatCard
          icon={FiCheckCircle}
          label="Available products"
          value={formatNumber(summary.availableProducts)}
          hint={`${formatNumber(summary.unitsAvailable)} unit(s) in stock`}
          tone="green"
        />
        <StatCard
          icon={FiShoppingCart}
          label="Sold products"
          value={formatNumber(summary.unitsSold)}
          hint={`${formatNumber(summary.totalPurchases)} total purchases`}
          tone="purple"
        />
        <StatCard
          icon={FiAlertTriangle}
          label="Out of stock"
          value={formatNumber(summary.outOfStockProducts)}
          hint={`${formatNumber(summary.lowStockProducts)} low stock`}
          tone="red"
        />
        <StatCard
          icon={FiShoppingCart}
          label="Total purchases"
          value={formatNumber(summary.totalPurchases)}
          hint="Successful marketplace orders"
          tone="blue"
        />
        <StatCard
          icon={FiDollarSign}
          label="Revenue generated"
          value={formatNaira(summary.revenue)}
          hint="Sum of amount paid"
          tone="green"
        />
      </div>

      <section className="admin-panel">
        <header className="admin-panel-head">
          <div>
            <h2>Marketplace products</h2>
            <p>
              You control the catalogue, the price and the stock. Buyers pay
              from their wallet and see the item in their Active Logs
              marketplace straight after it is published.
            </p>
          </div>
          <div className="admin-panel-tools">
            <label className="admin-search">
              <FiSearch />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search products"
                aria-label="Search products"
              />
            </label>
            <select
              className="alt-select"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              aria-label="Filter by category"
            >
              <option value="">All categories</option>
              {categories.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="admin-ghost-button"
              onClick={refresh}
              disabled={loading}
            >
              <FiRefreshCw className={loading ? "admin-spin" : ""} /> Refresh
            </button>
            <button
              type="button"
              className="admin-action-button"
              onClick={() => setFormOpen({ initial: null })}
            >
              <FiPlus /> Add product
            </button>
          </div>
        </header>

        <StatusFilterChips value={status} onChange={setStatus} />

        {error ? (
          <ErrorState message={error} onRetry={refresh} />
        ) : loading && !data ? (
          <LoadingState label="Loading marketplace products…" />
        ) : items.length === 0 ? (
          <EmptyState
            title={
              query || category || status
                ? "No products match these filters"
                : "No products yet"
            }
            description={
              query || category || status
                ? "Clear the search, category or status filter to see more."
                : "Add your first product to open the marketplace to buyers."
            }
            icon={FiBox}
          />
        ) : (
          <>
            <div className="alt-product-grid">
              {items.map((product, index) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  categories={categories}
                  index={index}
                  busy={busy}
                  onEdit={(entry) => setFormOpen({ initial: entry })}
                  onDelete={(entry) => setDeleting(entry)}
                  onToggleStatus={handleToggleStatus}
                />
              ))}
            </div>
            <p className="admin-table-footnote">
              Showing {formatNumber(items.length)} of{" "}
              {formatNumber(data?.total ?? items.length)} product(s). Low stock
              means 5 units or fewer.
            </p>
          </>
        )}
      </section>

      <PurchaseHistory
        search={historySearch}
        onSearch={setHistorySearch}
        data={history.data}
        loading={history.loading}
        error={history.error}
        onReload={history.refresh}
      />

      {/* Provider-backed catalogue and orders (Yankee Verify). Sits alongside
          the local product management above - it does not replace it. */}
      <AdminProviderMarketplace />

      {formOpen ? (
        <ProductForm
          categories={categories}
          initial={formOpen.initial}
          onClose={() => setFormOpen(null)}
          onSaved={handleSaved}
          onSave={handleSave}
          onAddStock={handleAddStock}
        />
      ) : null}

      {deleting ? (
        <Modal
          title="Delete product"
          onClose={() => (busy ? null : setDeleting(null))}
        >
          <p className="alt-confirm-copy">
            <FiClock className="alt-clock" /> You are about to delete{" "}
            <strong>{deleting.name}</strong>.
          </p>
          <p className="admin-muted-copy">
            A product that has already sold cannot be erased: its purchase
            history is a customer record, so it will be disabled instead and
            hidden from buyers.
          </p>
          <div className="admin-form-actions alt-confirm-actions">
            <button
              type="button"
              className="admin-ghost-button"
              onClick={() => setDeleting(null)}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              type="button"
              className="admin-action-button danger"
              onClick={handleDelete}
              disabled={busy}
            >
              {busy ? "Working…" : "Delete product"}
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function categoryLabel(categories, id) {
  const match = categories.find((entry) => entry.id === id);
  return match ? match.label : String(id || "");
}

export default ActiveLogsPage;
