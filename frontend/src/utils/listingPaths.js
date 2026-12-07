function slugifyText(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 180);
}

export function encodePublicListingParam(param) {
  return encodeURIComponent(String(param ?? ""));
}

export function buildListingPublicSlug(titleOrName, id) {
  const base = slugifyText(titleOrName) || "listing";
  const numericId = Number(id);
  if (!Number.isFinite(numericId) || numericId <= 0) {
    return base.slice(0, 200);
  }
  const suffix = `-${numericId}`;
  const maxBase = Math.max(1, 200 - suffix.length);
  return `${base.slice(0, maxBase)}${suffix}`;
}

/**
 * True when a URL :slug param already refers to this loaded listing
 * (exact public_slug, bare id, or any *- {id} legacy slug).
 */
export function listingParamMatches(listing, param) {
  if (!listing || param == null || param === "") {
    return false;
  }
  const raw = String(param).trim();
  if (!raw) {
    return false;
  }
  const publicSlug = listing.public_slug || listing.publicSlug;
  if (publicSlug && publicSlug === raw) {
    return true;
  }
  const id = Number(listing.id);
  if (!Number.isFinite(id) || id <= 0) {
    return false;
  }
  if (raw === String(id)) {
    return true;
  }
  const match = raw.match(/-(\d+)$/);
  return Boolean(match && Number(match[1]) === id);
}

export function eventDetailPath(event) {
  if (!event) {
    return "/events";
  }
  const slug = event.public_slug || event.publicSlug;
  if (slug) {
    return `/events/${slug}`;
  }
  return `/events/${buildListingPublicSlug(event.title, event.id)}`;
}

export function dealDetailPath(deal) {
  if (!deal) {
    return "/deals";
  }
  const slug = deal.public_slug || deal.publicSlug;
  if (slug) {
    return `/deals/${slug}`;
  }
  return `/deals/${buildListingPublicSlug(deal.title, deal.id)}`;
}

/** Full shareable URL for the current site (client-side). */
export function absoluteListingUrl(path) {
  const normalized = path?.startsWith("/") ? path : `/${path || ""}`;
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}${normalized}`;
  }
  return normalized;
}

export function influencerDetailPath(influencer) {
  if (!influencer) {
    return "/influencers";
  }
  const slug = influencer.public_slug || influencer.publicSlug;
  if (slug) {
    return `/influencers/${slug}`;
  }
  return `/influencers/${buildListingPublicSlug(influencer.name, influencer.id)}`;
}
