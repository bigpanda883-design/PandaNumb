/**
 * Support Tickets - /admin/support
 *
 * The live support desk. Every ticket and every reply comes from the database
 * (`support_tickets` / `support_messages`), never from a sample list.
 *
 * Reading order is deliberate: queue on the left, the selected conversation on
 * the right. A reply is stored as a support_messages row and delivered to the
 * customer through the existing notification system on the same request, so
 * the customer sees it in Notifications without a second action here.
 *
 * Styling: admin/admin.css (shared) + admin/AdminSupport.css (page scoped).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FiArrowRight,
  FiCheckCircle,
  FiClock,
  FiInbox,
  FiLifeBuoy,
  FiLoader,
  FiRefreshCw,
  FiSearch,
  FiSend,
} from "react-icons/fi";
import {
  fetchAdminSupportTicket,
  fetchAdminSupportTickets,
  replyToSupportTicket,
  setSupportTicketStatus,
} from "../../services/apiClient";
import { formatDate, formatRelative } from "./format";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  StatCard,
} from "./adminUi";
import "../../CSS/dashboard/admin/admin.css";
import "../../CSS/dashboard/admin/AdminSupport.css";

const STATUS_TABS = [
  { id: "", label: "All tickets" },
  { id: "pending", label: "Pending" },
  { id: "in_progress", label: "In progress" },
  { id: "resolved", label: "Resolved" },
];

function StatusTag({ status, label }) {
  return (
    <span className={`admin-status-tag is-support-${status}`}>
      {label || status}
    </span>
  );
}

function TicketList({ items, loading, activeId, onSelect }) {
  if (loading) return <LoadingState label="Loading the ticket queue…" />;
  if (!items.length) {
    return (
      <EmptyState
        title="No tickets in this view"
        description="Tickets customers submit from the Help Center appear here immediately."
      />
    );
  }
  return (
    <ul className="support-queue">
      {items.map((ticket, index) => (
        <li key={ticket.id}>
          <button
            type="button"
            className={`support-ticket-row admin-row-in${
              ticket.id === activeId ? " is-active" : ""
            }`}
            style={{ "--row-index": index }}
            onClick={() => onSelect(ticket.id)}
          >
            <span className="support-ticket-top">
              <strong>{ticket.subject}</strong>
              <StatusTag status={ticket.status} label={ticket.statusLabel} />
            </span>
            <span className="support-ticket-sub">
              {ticket.customerName}
              <i aria-hidden="true">·</i>
              <code>{String(ticket.id).slice(0, 8)}</code>
            </span>
            <span className="support-ticket-snippet">{ticket.message}</span>
            <span className="support-ticket-foot">
              <span>{formatRelative(ticket.createdAt)}</span>
              {ticket.replyCount > 0 ? (
                <span className="support-ticket-count">
                  {ticket.replyCount} repl
                  {ticket.replyCount === 1 ? "y" : "ies"}
                </span>
              ) : null}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function TicketDetail({ ticketId, onChanged }) {
  const [ticket, setTicket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState(null);
  const threadRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await fetchAdminSupportTicket(ticketId);
      setTicket(data);
    } catch (loadError) {
      setError(loadError?.message || "This ticket could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [ticketId]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) load();
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  // Keep the newest message in view after a reply.
  useEffect(() => {
    threadRef.current?.scrollTo?.({ top: threadRef.current.scrollHeight });
  }, [ticket]);

  const sendReply = async (event) => {
    event?.preventDefault?.();
    const body = reply.trim();
    if (body.length < 2 || sending) return;
    setSending(true);
    setNotice(null);
    try {
      const result = await replyToSupportTicket(ticketId, {
        body,
        status: "in_progress",
      });
      setTicket(result?.ticket || null);
      setReply("");
      setNotice({
        tone: "success",
        message: "Reply saved and delivered to the customer's notifications.",
      });
      onChanged?.();
    } catch (sendError) {
      setNotice({
        tone: "error",
        message: sendError?.message || "The reply could not be sent.",
      });
    } finally {
      setSending(false);
    }
  };

  const changeStatus = async (status) => {
    if (working) return;
    setWorking(true);
    setNotice(null);
    try {
      const result = await setSupportTicketStatus(ticketId, status);
      setTicket(result?.ticket || ticket);
      setNotice({
        tone: "success",
        message: `Ticket marked ${status.replace("_", " ")}.`,
      });
      onChanged?.();
    } catch (statusError) {
      setNotice({
        tone: "error",
        message: statusError?.message || "The status could not be changed.",
      });
    } finally {
      setWorking(false);
    }
  };

  if (loading) {
    return (
      <div className="support-detail">
        <LoadingState label="Opening the conversation…" />
      </div>
    );
  }
  if (error || !ticket) {
    return (
      <div className="support-detail">
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }

  return (
    <div className="support-detail">
      <header className="support-detail-head">
        <div>
          <span className="support-detail-eyebrow">
            Ticket <code>{String(ticket.id).slice(0, 8)}</code>
          </span>
          <h2>{ticket.subject}</h2>
          <p>
            <strong>{ticket.customerName}</strong> · {ticket.customerEmail} ·
            opened {formatDate(ticket.createdAt)}
          </p>
        </div>
        <StatusTag status={ticket.status} label={ticket.statusLabel} />
      </header>

      <div
        className="support-status-row"
        role="group"
        aria-label="Ticket status"
      >
        <button
          type="button"
          className={ticket.status === "pending" ? "is-active" : ""}
          onClick={() => changeStatus("pending")}
          disabled={working}
        >
          <FiClock /> Pending
        </button>
        <button
          type="button"
          className={ticket.status === "in_progress" ? "is-active" : ""}
          onClick={() => changeStatus("in_progress")}
          disabled={working}
        >
          <FiLifeBuoy /> In progress
        </button>
        <button
          type="button"
          className={ticket.status === "resolved" ? "is-active" : ""}
          onClick={() => changeStatus("resolved")}
          disabled={working}
        >
          <FiCheckCircle /> Resolved
        </button>
      </div>

      {notice ? (
        <Notice tone={notice.tone} onClose={() => setNotice(null)}>
          {notice.message}
        </Notice>
      ) : null}

      <div className="support-thread" ref={threadRef}>
        {(ticket.messages || []).map((message) => (
          <article
            key={message.id}
            className={`support-bubble ${
              message.authorType === "staff" ? "is-staff" : "is-customer"
            }`}
          >
            <header>
              <strong>
                {message.authorType === "staff"
                  ? message.authorName || "Support"
                  : ticket.customerName}
              </strong>
              <span>{formatDate(message.createdAt)}</span>
            </header>
            <p>{message.body}</p>
          </article>
        ))}
      </div>

      <form className="support-reply" onSubmit={sendReply}>
        <label className="admin-field">
          <span>Reply to {ticket.customerName}</span>
          <textarea
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            rows={3}
            maxLength={4000}
            placeholder="Write your reply. It is saved on the ticket and sent to the customer's notifications."
          />
          <small className="admin-field-hint">
            {reply.length}/4000 · never include a customer's password, OTP or
            card details in a reply.
          </small>
        </label>
        <div className="support-reply-actions">
          <button
            type="submit"
            className="admin-action-button"
            disabled={sending || reply.trim().length < 2}
          >
            {sending ? <FiLoader className="admin-spin" /> : <FiSend />}
            {sending ? "Sending…" : "Send reply"}
          </button>
          {ticket.status !== "resolved" ? (
            <button
              type="button"
              className="admin-ghost-button"
              onClick={() => changeStatus("resolved")}
              disabled={working}
            >
              <FiCheckCircle /> Mark resolved
            </button>
          ) : null}
        </div>
      </form>
    </div>
  );
}

function SupportPage() {
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeId, setActiveId] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const requestRef = useRef(0);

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
      .then(() =>
        fetchAdminSupportTickets({ status, search: query, limit: 100 }),
      )
      .then((payload) => {
        if (requestRef.current !== id) return;
        setData(payload);
        setError("");
        // Select the first ticket so the right pane is never an empty shell.
        setActiveId((current) => current || payload?.items?.[0]?.id || "");
      })
      .catch((loadError) => {
        if (requestRef.current !== id) return;
        setError(
          loadError?.message || "The support queue could not be loaded.",
        );
      })
      .finally(() => {
        if (requestRef.current === id) setLoading(false);
      });
  }, [status, query, reloadKey]);

  const items = useMemo(() => data?.items || [], [data]);
  const counts = data?.counts || {};

  // The selected ticket is DERIVED, never copied into state by an effect: if the
  // open ticket is not in the current filtered list (a status change, a new
  // search), fall back to the first visible one. That removes a whole class of
  // "setState during render/effect" bugs and a stale right-hand pane.
  const activeTicketId = useMemo(() => {
    if (activeId && items.some((ticket) => ticket.id === activeId)) {
      return activeId;
    }
    return items[0]?.id || "";
  }, [activeId, items]);

  const refreshAll = useCallback(() => setReloadKey((value) => value + 1), []);

  return (
    <div className="admin-page-body admin-support-page">
      <div className="admin-stat-grid">
        <StatCard
          icon={FiClock}
          label="Pending"
          value={counts.pending ?? 0}
          hint="Waiting for the first reply"
          tone="orange"
        />
        <StatCard
          icon={FiLifeBuoy}
          label="In progress"
          value={counts.in_progress ?? 0}
          hint="Reply sent, not resolved"
          tone="purple"
        />
        <StatCard
          icon={FiCheckCircle}
          label="Resolved"
          value={counts.resolved ?? 0}
          hint="Closed with an answer"
          tone="green"
        />
        <StatCard
          icon={FiInbox}
          label="Total tickets"
          value={data?.total ?? 0}
          hint="All time"
        />
      </div>

      <section className="admin-panel support-panel">
        <header className="admin-panel-head">
          <div>
            <h2>Ticket queue</h2>
            <p>
              Open a ticket to read the full complaint, reply, and change its
              status.
            </p>
          </div>
          <div className="admin-panel-tools">
            <label className="admin-search">
              <FiSearch />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search subject, customer or ticket id"
                aria-label="Search support tickets"
              />
            </label>
            <button
              type="button"
              className="admin-ghost-button"
              onClick={refreshAll}
              disabled={loading}
            >
              <FiRefreshCw className={loading ? "admin-spin" : ""} /> Refresh
            </button>
          </div>
        </header>

        <div
          className="admin-filter-row"
          role="group"
          aria-label="Ticket status"
        >
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.id || "all"}
              type="button"
              className={`admin-chip${status === tab.id ? " active" : ""}`}
              aria-pressed={status === tab.id}
              onClick={() => setStatus(tab.id)}
            >
              {tab.label}
              {tab.id ? ` (${counts[tab.id] ?? 0})` : ""}
            </button>
          ))}
        </div>

        {error ? (
          <ErrorState message={error} onRetry={refreshAll} />
        ) : (
          <div className="support-layout">
            <div className="support-queue-pane">
              <TicketList
                items={items}
                loading={loading && !data}
                activeId={activeTicketId}
                onSelect={setActiveId}
              />
            </div>
            <div className="support-detail-pane">
              {activeTicketId ? (
                <TicketDetail
                  key={activeTicketId}
                  ticketId={activeTicketId}
                  onChanged={refreshAll}
                />
              ) : (
                <div className="support-detail support-detail-empty">
                  <FiLifeBuoy />
                  <h3>Select a ticket</h3>
                  <p>
                    Choose a ticket from the queue to read the conversation and
                    reply. <FiArrowRight />
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export default SupportPage;
