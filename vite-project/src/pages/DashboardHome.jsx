import { useState } from "react";
import {
  FiEye,
  FiEyeOff,
  FiSmartphone,
  FiDollarSign,
  FiCheckCircle,
  FiCreditCard,
  FiPlus,
  FiArrowDownLeft,
  FiArrowUpRight,
  FiShoppingBag,
  FiArrowRight,
  FiZap,
  FiActivity,
} from "react-icons/fi";
import { Link, useNavigate } from "react-router-dom";
import { AppLogo } from "./marketplace/AppLogo";
import { useBalance } from "../hooks/useBalance";
import { useTransactions } from "../hooks/useTransactions";
import { usePersistedReveal } from "../hooks/usePersistedReveal";
import { useUsdToNgnRate } from "../wallet/exchangeRate";
import { DashboardHomeSkeleton } from "../components/skeleton/PageSkeletons";
import "../CSS/dashboard/pages/DashboardHome.css";

/** The real Buy Numbers page. Single source of truth for every Buy link here. */
const BUY_NUMBERS_PATH = "/buy";
/** The Active Logs marketplace (real accounts / logs for sale). */
const ACTIVE_LOGS_PATH = "/active-logs";
/** My Purchases - what the buyer has actually bought from Active Logs. */
const MY_PURCHASES_PATH = "/my-purchases";

function DashboardHome() {
  const navigate = useNavigate();

  // The user's own show/hide choice, remembered per account across log-out and
  // log-in (persistent storage, boolean only - never the balance itself).
  const balanceReveal = usePersistedReveal();
  const hideBalance = !balanceReveal.visible;
  const [currency, setCurrency] = useState("NGN");

  // Balance comes from the shared wallet store (never a literal), and the USD
  // figure is derived from the freshly fetched rate.
  const { animatedBalance, isLoading, error, retry } = useBalance();
  const {
    rate,
    isLoading: rateLoading,
    isFallback: rateIsFallback,
  } = useUsdToNgnRate();
  // Real activity, shared with the Transactions page. Empty for a new account.
  const allTransactions = useTransactions();
  const recentTransactions = allTransactions.slice(0, 3);
  const numbersPurchased = allTransactions.filter(
    (tx) => tx.type === "purchase" && tx.status === "SUCCESSFUL",
  ).length;
  const formatNaira = (value) =>
    new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: "NGN",
      minimumFractionDigits: 2,
    }).format(value || 0);

  const formatUsd = (value) => {
    if (!rate) return null;
    return `$${(value / rate).toFixed(2)}`;
  };

  // Show the skeleton only while the first fetch is genuinely in flight.
  //
  // This used to also wait for `balance === null`. The fetch sets that to null
  // when the balance endpoint is missing or unreachable (which is exactly what
  // happens on a static host or a phone on flaky mobile data), so the skeleton
  // never went away and the whole dashboard was stuck loading. `useBalance`
  // always settles `isLoading` to false, and a missing balance is rendered as
  // an explicit 0 / "unavailable" below rather than hanging the page.
  if (isLoading) {
    return <DashboardHomeSkeleton />;
  }

  // `animatedBalance` can still be 0 for a frame after loading ends (the
  // count-up animation); the displayed money value below uses it, so guard
  // against a null balance reading as NaN.
  const displayBalance = Number.isFinite(animatedBalance) ? animatedBalance : 0;

  return (
    <div className="dashboard-home-wrapper">
      <div className="dashboard-home-container">
        {/* BLUE BALANCE CARD */}
        <div className="balance-card-banner">
          <div className="balance-top-row">
            <button
              type="button"
              className="toggle-balance-btn"
              onClick={balanceReveal.toggle}
              aria-pressed={!hideBalance}
              aria-label={hideBalance ? "Show balance" : "Hide balance"}
              title={hideBalance ? "Show balance" : "Hide balance"}
            >
              <span>Available Balance</span>
              {/* Open eye = the balance is visible; closed eye = it is hidden.
                  The choice is remembered for this account, including after a
                  sign-out (see usePersistedReveal). */}
              {hideBalance ? <FiEyeOff /> : <FiEye />}
            </button>

            <div className="currency-toggle-pill">
              <button
                type="button"
                className={currency === "NGN" ? "active" : ""}
                onClick={() => setCurrency("NGN")}
              >
                ₦ NGN
              </button>
              <button
                type="button"
                className={currency === "USD" ? "active" : ""}
                onClick={() => setCurrency("USD")}
              >
                $ USD
              </button>
            </div>
          </div>

          {/* BALANCE DISPLAY */}
          <div className="balance-amount-display">
            {error ? (
              /* API failure - say so rather than showing a fake figure. */
              <div className="balance-error-text">
                <span>Balance unavailable right now.</span>
                <button
                  type="button"
                  className="balance-retry-btn"
                  onClick={retry}
                >
                  Retry
                </button>
              </div>
            ) : hideBalance ? (
              <div className="masked-dots">
                <span></span>
                <span></span>
                <span></span>
                <span></span>
                <span></span>
              </div>
            ) : (
              <span className="balance-text">
                {currency === "NGN"
                  ? formatNaira(displayBalance)
                  : rateLoading
                    ? "Loading rate…"
                    : (formatUsd(displayBalance) ?? "Rate unavailable")}
              </span>
            )}
          </div>

          {/* ACTION BUTTONS */}
          <div className="balance-actions-row">
            {rateIsFallback && currency === "USD" && !rateLoading && (
              <span className="rate-fallback-note">
                Offline rate · live rate unavailable
              </span>
            )}
            <button
              type="button"
              className="deposit-action-btn"
              onClick={() => navigate("/deposit")}
            >
              <FiPlus />
              <span>Deposit</span>
            </button>
            <button
              type="button"
              className="buy-number-action-btn"
              onClick={() => navigate(BUY_NUMBERS_PATH)}
            >
              <FiSmartphone />
              <span>Buy Number</span>
            </button>
          </div>
        </div>

        {/* QUICK ACTIONS - the main things a buyer does, given the most space
            and the most prominence on the page. Each card has its own route. */}
        <section className="quick-actions" aria-label="Quick actions">
          <div className="quick-actions-header">
            <h2 className="section-title">Quick actions</h2>
          </div>

          <div className="quick-actions-grid">
            {/* Primary: the REAL Buy Numbers page. */}
            <Link
              to={BUY_NUMBERS_PATH}
              className="quick-action-card primary"
              aria-label="Buy numbers"
            >
              <span className="quick-action-icon" aria-hidden="true">
                <FiSmartphone />
              </span>
              <span className="quick-action-copy">
                <strong>Buy Numbers</strong>
                <small>Live stock &amp; prices</small>
              </span>
              <FiArrowRight className="quick-action-arrow" aria-hidden="true" />
            </Link>

            {/* Purchase - what the buyer has already bought. */}
            <Link
              to={MY_PURCHASES_PATH}
              className="quick-action-card"
              aria-label="My purchases"
            >
              <span className="quick-action-icon purchase" aria-hidden="true">
                <FiShoppingBag />
              </span>
              <span className="quick-action-copy">
                <strong>Purchase</strong>
                <small>My purchases</small>
              </span>
            </Link>

            {/* Activity - wallet + transaction history. */}
            <Link
              to="/transactions"
              className="quick-action-card"
              aria-label="Activity and transactions"
            >
              <span className="quick-action-icon activity" aria-hidden="true">
                <FiActivity />
              </span>
              <span className="quick-action-copy">
                <strong>Activity</strong>
                <small>Transactions</small>
              </span>
            </Link>

            {/* Active Logs - the marketplace of ready accounts. This is the
                destination the old ambiguous "Buy" shortcut now points to. */}
            <Link
              to={ACTIVE_LOGS_PATH}
              className="quick-action-card"
              aria-label="Active Logs marketplace"
            >
              <span className="quick-action-icon logs" aria-hidden="true">
                <FiZap />
              </span>
              <span className="quick-action-copy">
                <strong>Active Logs</strong>
                <small>Ready-made accounts</small>
              </span>
            </Link>
          </div>
        </section>

        {/* STATS - a single compact strip, deliberately smaller than the actions
            above it so the shortcuts are what the eye lands on first. */}
        <section className="stats-cards-grid" aria-label="Account statistics">
          <div className="stat-card">
            <div className="stat-icon-circle blue">
              <FiSmartphone />
            </div>
            <div className="stat-copy">
              <div className="stat-value">{numbersPurchased}</div>
              <div className="stat-label">Purchased</div>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon-circle light-blue">
              <FiDollarSign />
            </div>
            <div className="stat-copy">
              <div className="stat-value">0</div>
              <div className="stat-label">Active</div>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon-circle check-blue">
              <FiCheckCircle />
            </div>
            <div className="stat-copy">
              <div className="stat-value">
                {
                  allTransactions.filter((tx) => tx.status === "SUCCESSFUL")
                    .length
                }
              </div>
              <div className="stat-label">Completed</div>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon-circle wallet-blue">
              <FiCreditCard />
            </div>
            <div className="stat-copy">
              {/* The stat tile obeys the same eye toggle as the banner - a
                  hidden balance must not leak here. */}
              <div className="stat-value">
                {hideBalance ? "•••" : formatNaira(displayBalance)}
              </div>
              <div className="stat-label">Wallet</div>
            </div>
          </div>
        </section>

        {/* POPULAR SERVICES */}
        <section className="popular-services-section">
          <div className="section-header-row">
            <h2 className="section-title">Popular services</h2>
            <button
              type="button"
              className="buy-link-btn"
              onClick={() => navigate("/buy")}
            >
              Buy a number
            </button>
          </div>

          <div className="popular-services-grid">
            <ServiceCard
              name="WhatsApp"
              category="whatsapp"
              subtext="Get a number"
              to="/buy/whatsapp"
            />
            <ServiceCard
              name="Telegram"
              category="telegram"
              subtext="Get a number"
              to="/buy/telegram"
            />
            <ServiceCard
              name="Instagram"
              category="instagram"
              subtext="Get a number"
              to="/buy/instagram"
            />
            <ServiceCard
              name="Gmail"
              category="gmail"
              subtext="Get a number"
              to="/buy/gmail"
            />
            <ServiceCard
              name="Discord"
              category="discord"
              subtext="Get a number"
              to="/buy/discord"
            />
            <ServiceCard
              name="Snapchat"
              category="snapchat"
              subtext="Get a number"
              to="/buy/snapchat"
            />
          </div>
        </section>

        {/* RECENT TRANSACTIONS */}
        <section className="recent-transactions-section">
          <div className="section-header-row">
            <h2 className="section-title">Recent Transactions</h2>
            <button
              type="button"
              className="buy-link-btn"
              onClick={() => navigate("/transactions")}
            >
              View all
            </button>
          </div>

          <div className="transaction-list">
            {recentTransactions.length > 0 ? (
              recentTransactions.map((tx) => (
                <TransactionRow
                  key={tx.id}
                  title={tx.title}
                  date={tx.date}
                  amount={tx.amount}
                  status={tx.status}
                />
              ))
            ) : (
              /* A brand-new account genuinely has no activity yet. */
              <div className="empty-state">
                <strong>No transactions yet</strong>
                <span>
                  Fund your wallet or buy a number and your activity shows up
                  here.
                </span>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function ServiceCard({ name, category, subtext, to }) {
  // A real link, not a div with onClick: the browser's own semantics then give
  // keyboard focus, middle-click/new-tab and correct history (back returns to
  // the dashboard), and the anchor carries ?service so a deep link still works
  // if the id is ever read from the query string.
  //
  // The icon is the platform's OWN official logo via <AppLogo>, so a card can
  // never show one app's mark for another app.
  return (
    <Link to={to} className="service-card" aria-label={`Buy a ${name} number`}>
      <div className="service-icon-wrapper">
        <AppLogo category={category} size={40} title={name} />
      </div>
      <div className="service-card-info">
        <h3 className="service-name">{name}</h3>
        <span className="service-subtext">{subtext}</span>
      </div>
    </Link>
  );
}

function TransactionRow({ title, date, amount, status }) {
  const isDeposit = amount >= 0;
  const displayAmount = `${isDeposit ? "+" : "-"}₦${Math.abs(
    amount,
  ).toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

  return (
    <article className="transaction-row">
      <span
        className={`transaction-icon ${isDeposit ? "deposit" : "purchase"}`}
      >
        {isDeposit ? <FiArrowDownLeft /> : <FiArrowUpRight />}
      </span>
      <div className="transaction-copy">
        <strong>{title}</strong>
        <span>{date}</span>
      </div>
      <div className="transaction-amount">
        <strong className={isDeposit ? "positive" : "negative"}>
          {displayAmount}
        </strong>
        <span className="status-badge">{status}</span>
      </div>
    </article>
  );
}

export default DashboardHome;
