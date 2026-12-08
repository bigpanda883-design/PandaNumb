/**
 * Active Logs marketplace - shared components.
 * Only components live here (see shared.js for the helpers) so Fast Refresh
 * works while a page is being edited.
 */
import { AVAILABILITY_META } from "./shared";

export function AvailabilityBadge({ availability }) {
  const meta = AVAILABILITY_META[availability] || AVAILABILITY_META.disabled;
  return <span className={`al-availability ${meta.tone}`}>{meta.label}</span>;
}
