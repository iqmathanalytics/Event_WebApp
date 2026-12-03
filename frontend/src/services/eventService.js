import api, { postKeepalive } from "./api";
import { encodePublicListingParam } from "../utils/listingPaths";
import {
  buildCacheKey,
  cachedClientFetch,
  clearClientCacheByPrefix,
  isAuthenticatedClient
} from "../utils/clientCache";

/** Short TTL so home reflects show/hide quickly (events list is uncached). */
const FEATURED_CLIENT_CACHE_TTL_MS = 15 * 1000;

function bustPublicEventCaches() {
  clearClientCacheByPrefix("events:featured");
  clearClientCacheByPrefix("events:list");
}

export { bustPublicEventCaches };

export async function fetchEvents(params = {}) {
  const response = await api.get("/events", { params });
  return response.data;
}

export async function fetchFeaturedEvents(params = {}) {
  const cacheKey = buildCacheKey("events:featured", {
    ...params,
    auth: isAuthenticatedClient() ? "1" : "0"
  });
  return cachedClientFetch(
    cacheKey,
    async () => {
      const response = await api.get("/events/featured", {
        params,
        // Avoid stale browser HTTP cache after organizer/admin visibility toggles.
        headers: { "Cache-Control": "no-cache", Pragma: "no-cache" }
      });
      return response.data;
    },
    { ttlMs: FEATURED_CLIENT_CACHE_TTL_MS }
  );
}

export async function fetchEventById(slugOrId, { ownerPreview = false } = {}) {
  const path = `/events/${encodePublicListingParam(slugOrId)}`;
  const minePath = `/events/mine/${encodePublicListingParam(slugOrId)}`;
  const hasToken = Boolean(typeof localStorage !== "undefined" && localStorage.getItem("accessToken"));

  if (ownerPreview && hasToken) {
    const response = await api.get(minePath);
    return response.data;
  }

  try {
    const response = await api.get(path, { optionalAuth: true });
    return response.data;
  } catch (err) {
    if (err?.response?.status === 404 && hasToken) {
      const response = await api.get(minePath);
      return response.data;
    }
    throw err;
  }
}

export async function fetchMyEvents() {
  const response = await api.get("/events/my-events");
  return response.data;
}

const EVENT_WRITE_TIMEOUT_MS = 45000;

export async function createEvent(payload) {
  const response = await api.post("/events", payload, { timeout: EVENT_WRITE_TIMEOUT_MS });
  bustPublicEventCaches();
  return response.data;
}

export async function updateEvent(id, payload) {
  const response = await api.put(`/events/${id}`, payload, { timeout: EVENT_WRITE_TIMEOUT_MS });
  bustPublicEventCaches();
  return response.data;
}

export async function deleteEvent(id) {
  const response = await api.delete(`/events/${id}`, { timeout: EVENT_WRITE_TIMEOUT_MS });
  bustPublicEventCaches();
  return response.data;
}

export function trackEventClick(slugOrId, payload = {}) {
  const path = `/events/${encodePublicListingParam(slugOrId)}/track-click`;
  return postKeepalive(path, payload).catch(() => ({ success: false }));
}

export function trackEventView(slugOrId, payload = {}) {
  const path = `/events/${encodePublicListingParam(slugOrId)}/track-view`;
  return postKeepalive(path, payload).catch(() => ({ success: false }));
}

export function trackEventPresence(slugOrId, { session_key } = {}) {
  const path = `/events/${encodePublicListingParam(slugOrId)}/presence`;
  return postKeepalive(path, { session_key }).catch(() => ({ success: false }));
}
