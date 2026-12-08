/**
 * Active Logs marketplace - /active-logs
 *
 * The buyer's side of the marketplace. Everything on this screen comes from
 * `/api/marketplace/products`: the catalogue, the stock level, the availability
 * label and the "new arrival" / "popular" flags. Nothing is fabricated here - an
 * empty catalogue renders an empty state, not demo products.
 *
 * Purchasing happens on the product details screen, where the price the server
 * will charge is shown before the buyer confirms.
 *
 * Styling: dashboard/pages/UserActiveLogs.css (scoped to `.user-activelogs-page`).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  FiArrowRight,
  FiCheck,
  FiChevronDown,
  FiClock,
  FiGrid,
  FiLoader,
  FiPackage,
  FiRefreshCw,
  FiSearch,
  FiShoppingBag,
  FiSliders,
  FiStar,
  FiX,
} from "react-icons/fi";
import { Link, useNavigate } from "react-router-dom";
import {
  fetchMarketplaceCategories,
  fetchMarketplaceProducts,
} from "../../services/apiClient";
import { AppLogo } from "./AppLogo";
import { CATEGORY_FALLBACK, categoryLabel, formatMoney } from "./shared";
import "../../CSS/dashboard/pages/UserActiveLogs.css";

const PRICE_FILTERS = [
  { id: "", label: "Any price", min: 0, max: Infinity },
  { id: "0-5000", label: "Under ₦5,000", min: 0, max: 5000 },
  { id: "5000-10000", label: "₦5,000 – ₦10,000", min: 5000, max: 10000 },
  { id: "10000-25000", label: "₦10,000 – ₦25,000", min: 10000, max: 25000 },
  { id: "25000+", label: "₦25,000+", min: 25000, max: Infinity },
];

const STOCK_FILTERS = [
  { id: "", label: "All stock" },
  { id: "in_stock", label: "In stock" },
  { id: "low_stock", label: "Low stock" },
  { id: "out_of_stock", label: "Out of stock" },
];

function ProductCard({ product, categories }) {
  const soldOut = product.availability === "out_of_stock";
  const disabled = soldOut || product.availability === "disabled";
  const [expanded, setExpanded] = useState(false);
  const navigate = useNavigate();

  const features = Array.isArray(product.features) ? product.features : [];

  const toggleDescription = (event) => {
    event.preventDefault();
    event.stopPropagation();
    setExpanded((value) => !value);
  };

  const buyNow = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!disabled) navigate(`/active-logs/${product.id}`);
  };

  return (
    <article className={`al-product-card${disabled ? " is-sold-out" : ""}`}>
      <div className="al-card-main">
        {/* 1. icon / image */}
        <div className="al-card-media">
          {product.imageUrl ? (
            <img src={product.imageUrl} alt="" loading="lazy" />
          ) : (
            <AppLogo category={product.category} size={54} />
          )}
        </div>

        {/* 2. category, title, price, stock */}
        <div className="al-card-info">
          <div className="al-card-eyebrow">
            <span>{categoryLabel(categories, product.category)}</span>
            {product.featured ? (
              <span className="al-badge premium">
                <FiStar /> Premium
              </span>
            ) : null}
            {product.isNew ? <span className="al-badge new">New</span> : null}
          </div>

          <h3>{product.name}</h3>

          <button
            type="button"
            className={`al-show-desc${expanded ? " is-open" : ""}`}
            aria-expanded={expanded}
            onClick={toggleDescription}
          >
            {expanded ? "Hide Description" : "Show Description"}
            <FiChevronDown className="al-desc-chevron" />
          </button>

          {expanded ? (
            <div className="al-card-description">
              <p>{product.description}</p>
              {features.length ? (
                <ul className="al-card-features">
                  {features.map((feature) => (
                    <li key={feature}>
                      <FiCheck /> {feature}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* 3. price, stock, BUY NOW */}
        <div className="al-card-buy">
          <span className="al-card-price">{formatMoney(product.price)}</span>
          <span className={`al-stock-badge ${soldOut ? "is-out" : "is-ok"}`}>
            <i aria-hidden="true" />
            {soldOut ? "Out of Stock" : `${product.stock} in stock`}
          </span>
          <button
            type="button"
            className="al-buynow"
            onClick={buyNow}
            disabled={disabled}
          >
            {soldOut ? "SOLD OUT" : "BUY NOW"}
          </button>
        </div>
      </div>
    </article>
  );
}

function ActiveLogsMarketplace() {
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [availability, setAvailability] = useState("");
  const [price, setPrice] = useState("");
  const [sort, setSort] = useState("recommended");
  const [reloadKey, setReloadKey] = useState(0);
  const [categories, setCategories] = useState(CATEGORY_FALLBACK);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestRef = useRef(0);

  // Category LABELS come from the server (an admin can rename or add one), but
  // product COUNTS come from /api/marketplace/products, which is the only
  // endpoint that counts live stock. Storing the label list here and reading
  // counts from `data.categories` keeps the two from overwriting each other.
  useEffect(() => {
    const controller = new AbortController();
    fetchMarketplaceCategories({ signal: controller.signal })
      .then((payload) => {
        if (Array.isArray(payload?.categories) && payload.categories.length) {
          setCategories(
            payload.categories.map((entry) => ({
              id: entry.id,
              label: entry.label,
            })),
          );
        }
      })
      .catch(() => {
        // The fallback list already matches the server's categories.
      });
    return () => controller.abort();
  }, []);

  // Debounce typing so the catalogue is refetched once, not per keystroke.
  useEffect(() => {
    if (draft === search) return undefined;
    const timer = setTimeout(() => setSearch(draft.trim()), 320);
    return () => clearTimeout(timer);
  }, [draft, search]);

  // One request per filter combination; an older response can never overwrite
  // a newer one because only the latest request id may set the data. The busy
  // flag is set inside the (deferred) fetch, not synchronously in the effect.
  useEffect(() => {
    const id = requestRef.current + 1;
    requestRef.current = id;
    const controller = new AbortController();
    Promise.resolve()
      .then(() => {
        if (requestRef.current === id) setLoading(true);
        return fetchMarketplaceProducts({
          search,
          category,
          availability,
          signal: controller.signal,
        });
      })
      .then((payload) => {
        if (requestRef.current !== id) return;
        setData(payload);
        setError("");
      })
      .catch((loadError) => {
        if (controller.signal.aborted || requestRef.current !== id) return;
        setError(
          loadError?.message ||
            "The marketplace could not be loaded. Please try again.",
        );
      })
      .finally(() => {
        if (requestRef.current === id) setLoading(false);
      });
    return () => controller.abort();
  }, [search, category, availability, reloadKey]);

  const allProducts = useMemo(() => data?.items || [], [data]);
  const categoryCounts = data?.categories || [];

  const priceRange = PRICE_FILTERS.find((entry) => entry.id === price);

  // The server filters search/category/availability; price and sort are applied
  // here to the same list so every chip on screen stays consistent.
  const products = useMemo(() => {
    let list = allProducts;
    if (priceRange) {
      list = list.filter(
        (item) =>
          Number(item.price) >= priceRange.min &&
          Number(item.price) <= priceRange.max,
      );
    }
    const sorted = [...list];
    if (sort === "price-asc") sorted.sort((a, b) => a.price - b.price);
    else if (sort === "price-desc") sorted.sort((a, b) => b.price - a.price);
    else if (sort === "newest")
      sorted.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    else if (sort === "popular")
      sorted.sort((a, b) => b.soldCount - a.soldCount);
    return sorted;
  }, [allProducts, priceRange, sort]);

  const newArrivals = useMemo(
    () => allProducts.filter((item) => item.isNew).slice(0, 4),
    [allProducts],
  );
  const popular = useMemo(
    () => allProducts.filter((item) => item.isPopular).slice(0, 4),
    [allProducts],
  );
  /**
   * The filtered products grouped by application, in the order the category
   * list defines. Empty groups are dropped so a filter never leaves a bare
   * header on the page.
   */
  const categoryGroups = useMemo(() => {
    const byCategory = new Map();
    products.forEach((product) => {
      const list = byCategory.get(product.category) || [];
      list.push(product);
      byCategory.set(product.category, list);
    });
    const ordered = (categories || []).map((entry) => ({
      id: entry.id,
      label: entry.label,
      items: byCategory.get(entry.id) || [],
    }));
    // Any product whose category is not in the list still gets a group, so
    // nothing can silently disappear from the catalogue.
    byCategory.forEach((items, id) => {
      if (!ordered.some((group) => group.id === id)) {
        ordered.push({ id, label: categoryLabel(categories, id), items });
      }
    });
    return ordered.filter((group) => group.items.length > 0);
  }, [products, categories]);

  const activeFilters =
    Boolean(search) ||
    Boolean(category) ||
    Boolean(availability) ||
    Boolean(price) ||
    sort !== "recommended";

  const clearFilters = () => {
    setDraft("");
    setSearch("");
    setCategory("");
    setAvailability("");
    setPrice("");
    setSort("recommended");
  };

  const refresh = () => setReloadKey((value) => value + 1);

  const isFirstLoad = loading && !data;

  return (
    <section className="user-activelogs-page">
      {/* Hero + search */}
      <header className="al-hero">
        <div className="al-hero-copy">
          <span className="al-hero-eyebrow">
            <FiShoppingBag /> ACTIVE LOGS MARKETPLACE
          </span>
          <h1>Buy verified digital accounts &amp; logs</h1>
          <p>
            Browse WhatsApp, Telegram, Instagram, Facebook, TikTok and Gmail
            products. Pay instantly from your Panda wallet and get your access
            details securely.
          </p>
          <div className="al-hero-actions">
            <Link to="/my-purchases" className="al-cta-ghost">
              My purchases <FiArrowRight />
            </Link>
            <Link to="/deposit" className="al-cta-ghost">
              Fund wallet <FiArrowRight />
            </Link>
          </div>
        </div>

        <form
          className="al-search-bar"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(draft.trim());
          }}
        >
          <FiSearch aria-hidden="true" />
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Search by product name or application…"
            aria-label="Search products by name or application"
          />
          {draft ? (
            <button
              type="button"
              className="al-search-clear"
              aria-label="Clear search"
              onClick={() => {
                setDraft("");
                setSearch("");
              }}
            >
              <FiX />
            </button>
          ) : null}
          <button type="submit" className="al-search-submit">
            Search
          </button>
        </form>
      </header>

      {/* Categories */}
      <nav className="al-categories" aria-label="Application categories">
        <button
          type="button"
          className={`al-category${category === "" ? " active" : ""}`}
          onClick={() => setCategory("")}
        >
          <span className="al-category-icon">
            <FiGrid />
          </span>
          <span>
            <strong>All products</strong>
            <small>{allProducts.length} available</small>
          </span>
        </button>
        {categories.map((entry) => {
          const count =
            categoryCounts.find((item) => item.id === entry.id)?.count ?? 0;
          return (
            <button
              key={entry.id}
              type="button"
              className={`al-category${category === entry.id ? " active" : ""}`}
              onClick={() => setCategory(category === entry.id ? "" : entry.id)}
            >
              <span className={`al-category-icon cat-${entry.id}`}>
                <AppLogo category={entry.id} size={30} />
              </span>
              <span>
                <strong>{entry.label}</strong>
                <small>
                  {count} product{count === 1 ? "" : "s"}
                </small>
              </span>
            </button>
          );
        })}
      </nav>

      {/* Filters */}
      <div className="al-toolbar">
        <div className="al-filter-group" aria-label="Price filter">
          <span className="al-filter-label">
            <FiSliders /> Price
          </span>
          {PRICE_FILTERS.map((entry) => (
            <button
              key={entry.id || "any"}
              type="button"
              className={`al-chip${price === entry.id ? " active" : ""}`}
              aria-pressed={price === entry.id}
              onClick={() => setPrice(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>

        <div className="al-filter-group" aria-label="Stock filter">
          <span className="al-filter-label">
            <FiPackage /> Stock
          </span>
          {STOCK_FILTERS.map((entry) => (
            <button
              key={entry.id || "all"}
              type="button"
              className={`al-chip${availability === entry.id ? " active" : ""}`}
              aria-pressed={availability === entry.id}
              onClick={() => setAvailability(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>

        <div className="al-toolbar-right">
          {activeFilters ? (
            <button
              type="button"
              className="al-clear-filters"
              onClick={clearFilters}
            >
              <FiX /> Clear all
            </button>
          ) : null}
          <label className="al-sort">
            <span>Sort</span>
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value)}
              aria-label="Sort products"
            >
              <option value="recommended">Recommended</option>
              <option value="newest">Newest first</option>
              <option value="popular">Most popular</option>
              <option value="price-asc">Price: low to high</option>
              <option value="price-desc">Price: high to low</option>
            </select>
          </label>
          <button
            type="button"
            className={`al-refresh${loading ? " is-busy" : ""}`}
            onClick={refresh}
            disabled={loading}
            aria-label="Refresh marketplace"
          >
            <FiRefreshCw className={loading ? "al-spin" : ""} />
          </button>
        </div>
      </div>

      {error ? (
        <div className="al-state is-error" role="alert">
          <FiX />
          <h3>The marketplace could not be loaded</h3>
          <p>{error}</p>
          <button type="button" className="al-primary-button" onClick={refresh}>
            Try again
          </button>
        </div>
      ) : isFirstLoad ? (
        <div className="al-state">
          <FiLoader className="al-spin" />
          <p>Loading the marketplace…</p>
        </div>
      ) : (
        <>
          {/* Curated rows are only useful once the catalogue is big enough that
              they surface something the grouped list does not already show at
              the top. With a small shop they would just repeat every product
              three times. */}
          {!activeFilters &&
          allProducts.length > 6 &&
          newArrivals.length > 0 ? (
            <ProductRow
              title="New arrivals"
              subtitle="Fresh stock just added by the admin"
              icon={FiClock}
              products={newArrivals}
              categories={categories}
            />
          ) : null}

          {!activeFilters && allProducts.length > 6 && popular.length > 0 ? (
            <ProductRow
              title="Popular products"
              subtitle="What other buyers are picking"
              icon={FiStar}
              products={popular}
              categories={categories}
            />
          ) : null}

          {/* "Recently added" is intentionally gone: the grouped catalogue below
              is already sorted newest-first inside each category, so a separate
              row of the same products added nothing but repetition. */}

          {/* Full catalogue */}
          <section className="al-results">
            <header className="al-results-head">
              <div>
                <h2>{search ? `Results for “${search}”` : "All products"}</h2>
                <p>
                  {products.length} product{products.length === 1 ? "" : "s"}
                  {category ? ` in ${categoryLabel(categories, category)}` : ""}
                </p>
              </div>
            </header>

            {products.length === 0 ? (
              <div className="al-state">
                <FiSearch />
                <h3>No products match your search</h3>
                <p>
                  Try a different keyword, or clear the category, price and
                  stock filters.
                </p>
                <button
                  type="button"
                  className="al-primary-button"
                  onClick={clearFilters}
                >
                  Clear filters
                </button>
              </div>
            ) : (
              /* Products grouped under their category, each group led by a blue
                 gradient header - the structure in the approved design. */
              <div className="al-catalogue">
                {categoryGroups.map((group) => (
                  <section key={group.id} className="al-group">
                    <h2 className="al-group-header">
                      {group.label.toUpperCase()}
                      <span>{group.items.length}</span>
                    </h2>
                    <div className="al-product-grid">
                      {group.items.map((product) => (
                        <ProductCard
                          key={product.id}
                          product={product}
                          categories={categories}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}

function ProductRow({ title, subtitle, icon: Icon, products, categories }) {
  return (
    <section className="al-row">
      <header className="al-row-head">
        <span className="al-row-icon">
          <Icon />
        </span>
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
      </header>
      <div className="al-product-grid is-row">
        {products.map((product) => (
          <ProductCard
            key={product.id}
            product={product}
            categories={categories}
          />
        ))}
      </div>
    </section>
  );
}

export default ActiveLogsMarketplace;
