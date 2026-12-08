/**
 * Active Logs product details - /active-logs/:id
 *
 * Shows one product with its REAL price, availability and stock, then runs the
 * wallet purchase:
 *
 *   1. the buyer is authenticated (route is behind ProtectedRoute, and the
 *      server rejects an anonymous purchase anyway),
 *   2. the live wallet balance is fetched and compared for an early hint - the
 *      SERVER is still what decides,
 *   3. availability and price are re-read from the server immediately before
 *      the purchase (never from state left over from the grid),
 *   4. one unit is reserved and the wallet debited atomically server-side,
 *   5. the confirmation names the real reference the server created.
 *
 * A failed purchase never shows a success screen - and an insufficient balance
 * shows a Deposit button instead of pretending anything was bought.
 */
import { useCallback, useEffect, useState } from "react";
import {
  FiAlertCircle,
  FiArrowLeft,
  FiArrowRight,
  FiCheckCircle,
  FiChevronRight,
  FiCopy,
  FiCreditCard,
  FiInfo,
  FiLoader,
  FiLock,
  FiPackage,
  FiRefreshCw,
  FiShoppingCart,
  FiX,
} from "react-icons/fi";
import { Link, useNavigate, useParams } from "react-router-dom";
import { fetchMarketplaceProduct } from "../../services/apiClient";
import { AppLogo } from "./AppLogo";
import { pushNotification } from "../../notifications/notificationStore";
import { useBalance } from "../../hooks/useBalance";
import { AvailabilityBadge } from "./shared.jsx";
import {
  buyProduct,
  categoryLabel,
  CATEGORY_FALLBACK,
  describePurchaseFailure,
  formatMoney,
  newIdempotencyKey,
} from "./shared";
import "../../CSS/dashboard/pages/UserActiveLogs.css";

function RelatedProduct({ product }) {
  return (
    <Link to={`/active-logs/${product.id}`} className="al-related-card">
      <div className="al-related-media">
        {product.imageUrl ? (
          <img src={product.imageUrl} alt="" loading="lazy" />
        ) : (
          <AppLogo category={product.category} size={34} />
        )}
      </div>
      <div className="al-related-body">
        <strong>{product.name}</strong>
        <small>{formatMoney(product.price)}</small>
      </div>
      <AvailabilityBadge availability={product.availability} />
      <FiChevronRight className="al-related-arrow" />
    </Link>
  );
}

function ActiveLogsProductDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { balance, isLoading: balanceLoading } = useBalance();

  const [product, setProduct] = useState(null);
  const [related, setRelated] = useState([]);
  const [categories] = useState(CATEGORY_FALLBACK);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [purchases, setPurchases] = useState([]); // confirmed purchases this visit
  const [buying, setBuying] = useState(false);
  const [failure, setFailure] = useState(null);
  const [attemptKey, setAttemptKey] = useState(null);

  const [copiedRef, setCopiedRef] = useState("");

  const load = useCallback(
    async (signal) => {
      setLoading(true);
      try {
        const payload = await fetchMarketplaceProduct(id, { signal });
        setProduct(payload?.product || null);
        setRelated(payload?.related || []);
        setError("");
      } catch (loadError) {
        if (loadError?.name === "AbortError") return;
        setError(loadError?.message || "This product could not be loaded.");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [id],
  );

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load]);

  const soldOut = product?.availability === "out_of_stock";
  const disabled = product?.availability === "disabled";

  const lowBalance =
    typeof balance === "number" &&
    product &&
    balance < Number(product.price) &&
    !soldOut;

  const handlePurchase = async () => {
    if (buying || !product || soldOut || disabled) return;
    setFailure(null);

    // Reuse the key only for a retry of the SAME attempt, so a network retry
    // cannot charge twice but a deliberate second purchase can still happen.
    const key = attemptKey || newIdempotencyKey();
    setAttemptKey(key);
    setBuying(true);

    // Re-verify the live product right before buying: the price and stock on
    // screen might be older than the database.
    try {
      const fresh = await fetchMarketplaceProduct(product.id);
      if (fresh?.product) {
        setProduct(fresh.product);
        setRelated(fresh.related || []);
      }
      if (fresh?.product?.availability === "out_of_stock") {
        setFailure({
          code: "OUT_OF_STOCK",
          status: 409,
          message: "This product just sold out. Please pick another.",
        });
        setBuying(false);
        setAttemptKey(null);
        return;
      }
    } catch {
      // The purchase call below will report the real state; a failed pre-check
      // must not block a purchase the server would allow.
    }

    const result = await buyProduct({
      productId: product.id,
      idempotencyKey: key,
    });

    if (result.ok) {
      setPurchases((current) => [result.purchase, ...current]);
      setFailure(null);
      setAttemptKey(null);
      pushNotification({
        type: "purchase",
        title: "Marketplace purchase successful",
        description: `${result.purchase.productName} · ${formatMoney(
          result.purchase.amount,
        )} · ${result.purchase.reference}`,
        path: "/my-purchases",
      });
      // Refresh the stock shown, then let the page settle.
      load();
    } else {
      setFailure(result);
      if (result.code === "OUT_OF_STOCK" || result.code === "UNAVAILABLE") {
        load();
      }
    }
    setBuying(false);
  };

  const copyReference = async (reference) => {
    try {
      await navigator.clipboard.writeText(reference);
      setCopiedRef(reference);
      setTimeout(() => setCopiedRef(""), 1600);
    } catch {
      // Clipboard permission denied - the reference is on screen anyway.
    }
  };

  if (loading && !product) {
    return (
      <section className="user-activelogs-page">
        <div className="al-state">
          <FiLoader className="al-spin" />
          <p>Loading product…</p>
        </div>
      </section>
    );
  }

  if (error || !product) {
    return (
      <section className="user-activelogs-page">
        <div className="al-state is-error" role="alert">
          <FiAlertCircle />
          <h3>Product unavailable</h3>
          <p>
            {error ||
              "This product is no longer listed. It may have been removed by the admin."}
          </p>
          <Link to="/active-logs" className="al-primary-button">
            Back to marketplace
          </Link>
        </div>
      </section>
    );
  }

  const failureView = failure ? describePurchaseFailure(failure) : null;
  const FailureIcon = failureView?.tone === "warning" ? FiInfo : FiAlertCircle;

  return (
    <section className="user-activelogs-page al-details-page">
      <button
        type="button"
        className="al-back-link"
        onClick={() => navigate("/active-logs")}
      >
        <FiArrowLeft /> All products
      </button>

      {/* Success confirmation(s) */}
      {purchases.map((purchase) => (
        <div key={purchase.id} className="al-confirmation" role="status">
          <span className="al-confirmation-icon">
            <FiCheckCircle />
          </span>
          <div>
            <h3>Purchase confirmed</h3>
            <p>
              <strong>{purchase.productName}</strong> is now in your purchases.
              Reference <code>{purchase.reference}</code>.
            </p>
            <div className="al-confirmation-actions">
              <Link to="/my-purchases" className="al-primary-button">
                Open My Purchases <FiArrowRight />
              </Link>
              <button
                type="button"
                className="al-ghost-button"
                onClick={() => copyReference(purchase.reference)}
              >
                <FiCopy />{" "}
                {copiedRef === purchase.reference ? "Copied" : "Copy reference"}
              </button>
            </div>
          </div>
        </div>
      ))}

      <div className="al-details-grid">
        <div className="al-details-media">
          {product.imageUrl ? (
            <img src={product.imageUrl} alt={product.name} />
          ) : (
            <span className="al-details-fallback">
              <AppLogo category={product.category} size={84} />
            </span>
          )}
        </div>

        <div className="al-details-info">
          <span className="al-details-cat">
            {categoryLabel(categories, product.category)}
          </span>
          <h1>{product.name}</h1>
          <div className="al-details-meta">
            <AvailabilityBadge availability={product.availability} />
            <span className="al-details-stock">
              <FiPackage />{" "}
              {product.stock > 0 ? `${product.stock} in stock` : "Out of stock"}
            </span>
            {product.soldCount > 0 ? (
              <span className="al-details-sold">{product.soldCount} sold</span>
            ) : null}
          </div>

          <p className="al-details-description">{product.description}</p>

          <div className="al-buy-box">
            <div className="al-buy-price">
              <small>Price</small>
              <strong>{formatMoney(product.price)}</strong>
            </div>
            <div className="al-buy-wallet">
              <small>Wallet balance</small>
              <strong>
                {balanceLoading && balance === null
                  ? "Loading…"
                  : formatMoney(balance ?? 0)}
              </strong>
            </div>

            {lowBalance ? (
              <div className="al-buy-warning">
                <FiInfo />
                <span>
                  Your balance is lower than this product's price. Deposit to
                  your wallet to complete the purchase.
                </span>
              </div>
            ) : null}

            {failureView ? (
              <div
                className={`al-buy-failure ${failureView.tone}`}
                role="alert"
              >
                <FailureIcon />
                <div>
                  <strong>{failureView.title}</strong>
                  <p>{failure?.message}</p>
                </div>
                <button
                  type="button"
                  className="al-failure-close"
                  aria-label="Dismiss"
                  onClick={() => {
                    setFailure(null);
                    setAttemptKey(null);
                  }}
                >
                  <FiX />
                </button>
              </div>
            ) : null}

            <div className="al-buy-actions">
              {failureView?.needsDeposit ||
              (lowBalance && !purchases.length) ? (
                <Link to="/deposit" className="al-primary-button">
                  <FiCreditCard /> Deposit to wallet
                </Link>
              ) : null}

              <button
                type="button"
                className="al-primary-button al-buy-button"
                onClick={handlePurchase}
                disabled={buying || soldOut || disabled}
              >
                {buying ? (
                  <>
                    <FiLoader className="al-spin" /> Processing…
                  </>
                ) : soldOut ? (
                  "Out of stock"
                ) : disabled ? (
                  "Unavailable"
                ) : (
                  <>
                    <FiShoppingCart /> Buy now · {formatMoney(product.price)}
                  </>
                )}
              </button>
            </div>

            <p className="al-secure-note">
              <FiLock /> Paid from your Panda wallet. Your access details are
              encrypted and only visible to you in My Purchases.
            </p>
          </div>
        </div>
      </div>

      {related.length > 0 ? (
        <section className="al-related">
          <header className="al-row-head">
            <span className="al-row-icon">
              <FiRefreshCw />
            </span>
            <div>
              <h2>Related products</h2>
              <p>More {categoryLabel(categories, product.category)} products</p>
            </div>
          </header>
          <div className="al-related-grid">
            {related.map((item) => (
              <RelatedProduct key={item.id} product={item} />
            ))}
          </div>
        </section>
      ) : null}
    </section>
  );
}

export default ActiveLogsProductDetails;
