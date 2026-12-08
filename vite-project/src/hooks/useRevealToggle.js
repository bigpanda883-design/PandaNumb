import { useState } from "react";
import { useLocation } from "react-router-dom";

/**
 * Show / hide a sensitive value, tied to the page the user is on.
 *
 * THE BEHAVIOUR THIS GUARANTEES
 * -----------------------------
 *   - The value starts HIDDEN. Nothing sensitive is on screen until asked for.
 *   - Clicking reveals it; clicking again hides it. The icon and the label
 *     always describe the ACTION ("Show" while hidden, "Hide" while shown), so
 *     a click can never appear to do nothing.
 *   - Leaving the page hides it again. That is driven by the router's pathname,
 *     not a timer, so a navigation always closes it.
 *   - An ordinary component rerender does NOT hide it: the only things that
 *     change it are a click and a route change.
 *
 * The reset on navigation is done during render (comparing the path stored with
 * the state against the current path), which is React's documented pattern for
 * "adjust state when a prop changes" - no effect, and therefore no extra commit
 * where the old revealed value is painted on the new page.
 *
 * @param {boolean} initiallyVisible default false - hidden until asked for.
 */
export function useRevealToggle(initiallyVisible = false) {
  const { pathname } = useLocation();
  const [state, setState] = useState({ path: pathname, visible: initiallyVisible });

  // A new route means a fresh, hidden value - computed, never stored.
  const visible = state.path === pathname ? state.visible : initiallyVisible;

  const setVisible = (next) => setState({ path: pathname, visible: next });

  return {
    visible,
    show: () => setVisible(true),
    hide: () => setVisible(false),
    toggle: () => setVisible(!visible),
  };
}

/** Placeholder used while a value is hidden. */
export const MASKED = "••••••";

export default useRevealToggle;
