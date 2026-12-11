import { NavLink } from "react-router-dom";
import {
  FiGrid,
  FiShoppingBag,
  FiShoppingCart,
  FiSmartphone,
  FiUser,
} from "react-icons/fi";
import "../CSS/dashboard/components/MobileBottomNav.css";

/**
 * Mobile tabs: Home · Buy · My Purchases · Active Logs · Profile.
 *
 *   Buy            the OTP number purchasing page (/buy)
 *   My Purchases   the ONE purchase history page - shopping-bag icon
 *   Active Logs    the digital account / Telegram marketplace - store icon
 *
 * `end` keeps /buy from being marked active on /buy/:serviceId... it is not,
 * because NavLink matches by path segment: /buy/whatsapp keeps Buy active, and
 * /active-logs/:id keeps Active Logs active. That is intended.
 */
const navItems = [
  { label: "Home", to: "/dashboard", icon: FiGrid },
  { label: "Buy", to: "/buy", icon: FiSmartphone },
  { label: "My Purchases", to: "/my-purchases", icon: FiShoppingBag },
  { label: "Active Logs", to: "/active-logs", icon: FiShoppingCart },
  { label: "Profile", to: "/profile", icon: FiUser },
];

const MobileBottomNav = () => {
  return (
    <nav className="mobile-bottom-nav" aria-label="Mobile Navigation">
      {navItems.map(({ label, to, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === "/dashboard"}
          className={({ isActive }) =>
            `mobile-nav-item${isActive ? " active" : ""}`
          }
        >
          <div className="icon-pill">
            <Icon className="mobile-nav-icon" aria-hidden="true" />
          </div>
          <span className="mobile-nav-label">{label}</span>
        </NavLink>
      ))}
    </nav>
  );
};

export default MobileBottomNav;
