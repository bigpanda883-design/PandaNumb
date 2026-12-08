/**
 * Panda Number - live voucher inventory (customer side)
 * =====================================================
 *
 * The Buy page never talks to the SMS provider and never decides a stock level
 * or a price. It asks OUR backend, which holds the provider key, reads the real
 * provider stock and returns the vouchers that can actually be sold - each with
 * its live stock and the selling price Panda Number charges.
 *
 *   GET /api/inventory/service/:serviceId?country=usa   -> { countries[] }
 *   GET /api/inventory/offer?countrySlug&serviceId&variantId -> { selected, candidates[] }
 *
 * Nothing here is cached in the browser: a stock figure that is a minute old is
 * still "a figure", and the whole point of this page is live availability.
 */

import { apiRequest } from "./apiClient.js";

/**
 * Every country that can sell this service right now, with its vouchers.
 *
 * @param {string} serviceId  catalogue card id, e.g. "facebook"
 * @param {{country?: string, signal?: AbortSignal}} [options]
 *   `country` limits the (provider) work to one country - used by the USA
 *   filters so they return in one upstream call instead of scanning the world.
 */
export async function fetchServiceInventory(
  serviceId,
  { country, signal } = {},
) {
  if (!serviceId) throw new Error("Choose a service first.");
  const query = country ? `?country=${encodeURIComponent(country)}` : "";
  return apiRequest(
    `/api/inventory/service/${encodeURIComponent(serviceId)}${query}`,
    { signal, operation: "load live inventory" },
  );
}

/**
 * Re-check ONE offer live: the selected voucher (or the preferred one when
 * `variantId` is omitted) plus every compatible fallback voucher.
 */
export async function fetchOffer({
  countrySlug,
  serviceId,
  variantId,
  signal,
} = {}) {
  if (!countrySlug || !serviceId) {
    throw new Error("A country and a service are required.");
  }
  const params = new URLSearchParams({ countrySlug, serviceId });
  if (variantId) params.set("variantId", variantId);
  return apiRequest(`/api/inventory/offer?${params}`, {
    signal,
    operation: "check live availability",
  });
}
