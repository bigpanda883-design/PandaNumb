import { useCallback, useEffect, useState } from "react";
import { getBalanceVisible, setBalanceVisible } from "../auth/authStorage";

/** Fired locally by this hook and across tabs so every balance card in the app
 * (dashboard banner, header, etc.) agrees on the current state. */
const BALANCE_VISIBILITY_EVENT = "panda-balance-visibility-change";

/**
 * Show / hide a wallet balance, remembering the user's choice indefinitely.
 *
 * BEHAVIOUR
 * ---------
 *   - Default is VISIBLE for anyone who has never used the eye icon.
 *   - Opening the balance shows the figure + open-eye icon; closing hides it
 *     behind dots + closed-eye icon.
 *   - The choice is written to persistent storage keyed to the account e-mail,
 *     so it is still in effect after a sign-out and a later sign-in. It is NOT
 *     part of the session, and the balance value itself is never stored - only
 *     the boolean "should this account's balance be visible".
 *   - Unlike `useRevealToggle` (which intentionally re-hides on every route
 *     change), this preference survives navigation: hiding your balance and
 *     going to Buy does not make it pop back open.
 *
 * @returns {{ visible: boolean, toggle: () => void, show: () => void, hide: () => void }}
 */
export function usePersistedReveal() {
  // The stored value is read once on mount. An account that has never used the
  // eye icon gets the documented default: VISIBLE.
  const [visible, setVisible] = useState(() => getBalanceVisible());

  const persist = useCallback((next) => {
    setVisible(next);
    setBalanceVisible(next);
    try {
      window.dispatchEvent(
        new CustomEvent(BALANCE_VISIBILITY_EVENT, {
          detail: { visible: next },
        }),
      );
    } catch {
      // CustomEvent is unavailable in some test environments - non-fatal.
    }
  }, []);

  // Keep in sync with another balance card / another tab.
  useEffect(() => {
    const onLocal = (event) => {
      if (typeof event.detail?.visible === "boolean") {
        setVisible(event.detail.visible);
      }
    };
    const onStorage = (event) => {
      if (event.key === "panda-numbers-balance-visibility") {
        setVisible(getBalanceVisible());
      }
    };
    window.addEventListener(BALANCE_VISIBILITY_EVENT, onLocal);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(BALANCE_VISIBILITY_EVENT, onLocal);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return {
    visible,
    show: () => persist(true),
    hide: () => persist(false),
    toggle: () => persist(!visible),
  };
}

export default usePersistedReveal;
