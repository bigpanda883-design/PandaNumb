import { useState } from "react";
import { Link } from "react-router-dom";
import {
  FiBell,
  FiArrowRight,
  FiCheck,
  FiTrash2,
  FiX,
  FiCalendar,
  FiInbox,
} from "react-icons/fi";
import { useNotifications } from "../hooks/useNotifications";
import {
  markAllNotificationsRead,
  markNotificationRead,
  removeNotification,
} from "../notifications/notificationStore";
import {
  deleteNotificationOnServer,
  markAllNotificationsReadOnServer,
  markNotificationReadOnServer,
} from "../services/apiClient";
import "../CSS/dashboard/pages/Notifications.css";
import { usePageLoading } from "../hooks/usePageLoading";
import { NotificationsSkeleton } from "../components/skeleton/PageSkeletons";

// No sample/demo history: a new account starts empty, so every notification
// here comes from a real action recorded by the shared store or the server.
function Notifications() {
  const { notifications, unreadCount } = useNotifications();
  const [openId, setOpenId] = useState("");
  const { isLoading } = usePageLoading();

  const openNotification = (item) => {
    // Opening marks it read immediately: the dot disappears and the header
    // badge drops, while the card stays on the page as history.
    if (!item.read) {
      markNotificationRead(item.id);
      if (item.source === "server") {
        markNotificationReadOnServer(item.id).catch(() => {});
      }
    }
    setOpenId(item.id);
  };

  const handleMarkAll = () => {
    markAllNotificationsRead();
    markAllNotificationsReadOnServer().catch(() => {});
  };

  const handleDelete = (item) => {
    removeNotification(item.id);
    if (item.source === "server") {
      deleteNotificationOnServer(item.id).catch(() => {});
    }
    setOpenId((current) => (current === item.id ? "" : current));
  };

  const selected = notifications.find((item) => item.id === openId) || null;

  if (isLoading) return <NotificationsSkeleton />;

  return (
    <section className="notifications-page-container">
      <div className="notifications-header">
        <h1>Notifications</h1>
        <p>
          {unreadCount > 0
            ? `You have ${unreadCount} unread notification${
                unreadCount === 1 ? "" : "s"
              }.`
            : "Everything happening on your account."}
        </p>
        {unreadCount > 0 && (
          <button
            type="button"
            className="notifications-mark-all-btn"
            onClick={handleMarkAll}
          >
            <FiCheck aria-hidden="true" />
            Mark all as read
          </button>
        )}
      </div>

      {notifications.length === 0 ? (
        <div className="notification-empty-card">
          <FiBell className="empty-bell-icon" />
          <h2>No notifications yet</h2>
          <p>Important account updates will appear here.</p>
          <Link to="/dashboard" className="back-dashboard-btn">
            Back to dashboard <FiArrowRight />
          </Link>
        </div>
      ) : (
        <div className="notifications-layout">
          <ul className="notifications-list-wrapper">
            {notifications.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`notification-card${
                    item.read ? "" : " notification-card-unread"
                  }${openId === item.id ? " is-open" : ""}`}
                  onClick={() => openNotification(item)}
                  aria-expanded={openId === item.id}
                >
                  <span className="notification-card-main">
                    <h2 className="notification-title">{item.title}</h2>
                    <p className="notification-description">
                      {item.description}
                    </p>
                    <span className="notification-date">
                      <FiCalendar aria-hidden="true" /> {item.date}
                    </span>
                  </span>
                  {!item.read ? (
                    <span
                      className="notification-unread-dot"
                      aria-label="Unread"
                    />
                  ) : null}
                </button>
                <div className="notification-card-actions">
                  <button
                    type="button"
                    className="notification-delete-btn"
                    onClick={() => handleDelete(item)}
                    aria-label={`Delete notification: ${item.title}`}
                    title="Delete this notification"
                  >
                    <FiTrash2 /> Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {/* A readable detail panel: the full message, its exact date and
              time, and a close button. It is a sibling of the list so it can
              sit beside it on desktop and below it on mobile. */}
          {selected ? (
            <aside
              className="notification-detail-panel"
              role="dialog"
              aria-label="Notification details"
            >
              <header>
                <span className="notification-detail-badge">
                  <FiInbox aria-hidden="true" />
                  {selected.type || "Notification"}
                </span>
                <button
                  type="button"
                  className="notification-detail-close"
                  onClick={() => setOpenId("")}
                  aria-label="Close notification"
                >
                  <FiX />
                </button>
              </header>
              <h2>{selected.title}</h2>
              <p className="notification-detail-body">{selected.description}</p>
              <footer>
                <FiCalendar aria-hidden="true" />
                <span>{selected.date}</span>
                {selected.read ? <em>Read</em> : <em>Unread</em>}
              </footer>
              {selected.path ? (
                <Link to={selected.path} className="notification-detail-link">
                  Open related page <FiArrowRight />
                </Link>
              ) : null}
            </aside>
          ) : null}
        </div>
      )}
    </section>
  );
}

export default Notifications;
