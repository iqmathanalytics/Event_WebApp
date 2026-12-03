const ApiError = require("../utils/ApiError");
const { findEventById } = require("../models/eventModel");
const linkModel = require("../models/eventCheckInLinkModel");
const { dashboardUrl } = require("../utils/brandEmail");

function buildCheckInShareUrl(token) {
  return dashboardUrl(`/check-in/link/${encodeURIComponent(token)}`);
}

function mapLinkRow(row, { includeToken = false } = {}) {
  if (!row) {
    return null;
  }
  const token = String(row.token || "");
  const active = Number(row.is_active) === 1 && !row.revoked_at;
  // Owners get the raw token so the client can build a same-origin share URL (local vs prod).
  const showToken = includeToken || active;
  return {
    id: row.id,
    event_id: row.event_id,
    label: row.label || "",
    is_active: active,
    revoked_at: row.revoked_at || null,
    last_used_at: row.last_used_at || null,
    created_at: row.created_at || null,
    token_prefix: token ? `${token.slice(0, 8)}…` : "",
    token: showToken && token ? token : null,
    url: showToken && token ? buildCheckInShareUrl(token) : null
  };
}

async function assertOwnsEvent(eventId, ownerUserId) {
  const event = await findEventById(eventId);
  if (!event) {
    throw new ApiError(404, "Event not found");
  }
  if (Number(event.organizer_id) !== Number(ownerUserId)) {
    throw new ApiError(403, "You can only manage check-in links for your own events.");
  }
  return event;
}

async function getLinkQuota(eventId) {
  const used = await linkModel.countLinksForEvent(eventId);
  return {
    used,
    max: linkModel.MAX_LINKS_PER_EVENT,
    remaining: Math.max(0, linkModel.MAX_LINKS_PER_EVENT - used)
  };
}

async function listEventCheckInLinks(ownerUserId, eventId) {
  await assertOwnsEvent(eventId, ownerUserId);
  const [rows, quota] = await Promise.all([
    linkModel.listLinksForOwner(eventId, ownerUserId),
    getLinkQuota(eventId)
  ]);
  return {
    links: rows.map((row) => mapLinkRow(row, { includeToken: false })),
    quota
  };
}

async function createEventCheckInLink(ownerUserId, eventId, { label } = {}) {
  const event = await assertOwnsEvent(eventId, ownerUserId);
  const quota = await getLinkQuota(eventId);
  if (quota.remaining < 1) {
    throw new ApiError(
      400,
      `You can create up to ${quota.max} check-in links per event. Deleted links still count toward this limit.`
    );
  }

  const created = await linkModel.createLink({
    eventId,
    ownerUserId,
    label: label || "Door staff"
  });

  return {
    event: {
      id: event.id,
      title: event.title
    },
    link: mapLinkRow(created, { includeToken: true }),
    quota: await getLinkQuota(eventId)
  };
}

async function revokeEventCheckInLink(ownerUserId, eventId, linkId) {
  await assertOwnsEvent(eventId, ownerUserId);
  const link = await linkModel.findLinkByIdForOwner(linkId, ownerUserId);
  if (!link || Number(link.event_id) !== Number(eventId)) {
    throw new ApiError(404, "Check-in link not found");
  }
  if (Number(link.is_active) !== 1 && link.revoked_at) {
    return { revoked: true, alreadyRevoked: true, link: mapLinkRow(link) };
  }
  const ok = await linkModel.revokeLink(linkId, ownerUserId);
  if (!ok) {
    throw new ApiError(400, "Could not revoke this check-in link.");
  }
  const updated = await linkModel.findLinkByIdForOwner(linkId, ownerUserId);
  return { revoked: true, link: mapLinkRow(updated) };
}

async function activateEventCheckInLink(ownerUserId, eventId, linkId) {
  await assertOwnsEvent(eventId, ownerUserId);
  const link = await linkModel.findLinkByIdForOwner(linkId, ownerUserId);
  if (!link || Number(link.event_id) !== Number(eventId)) {
    throw new ApiError(404, "Check-in link not found");
  }
  if (Number(link.is_active) === 1 && !link.revoked_at) {
    return {
      activated: true,
      alreadyActive: true,
      link: mapLinkRow(link, { includeToken: false })
    };
  }
  const ok = await linkModel.activateLink(linkId, ownerUserId);
  if (!ok) {
    throw new ApiError(400, "Could not activate this check-in link.");
  }
  const updated = await linkModel.findLinkByIdForOwner(linkId, ownerUserId);
  return {
    activated: true,
    link: mapLinkRow(updated, { includeToken: false })
  };
}

async function deleteEventCheckInLink(ownerUserId, eventId, linkId) {
  await assertOwnsEvent(eventId, ownerUserId);
  const link = await linkModel.findLinkByIdForOwner(linkId, ownerUserId);
  if (!link || Number(link.event_id) !== Number(eventId)) {
    throw new ApiError(404, "Check-in link not found");
  }
  const isRevoked = Number(link.is_active) !== 1 || Boolean(link.revoked_at);
  if (!isRevoked) {
    throw new ApiError(400, "Revoke the link before deleting it.");
  }
  const ok = await linkModel.softDeleteRevokedLink(linkId, ownerUserId);
  if (!ok) {
    throw new ApiError(400, "Could not delete this check-in link.");
  }
  return {
    deleted: true,
    quota: await getLinkQuota(eventId)
  };
}

/**
 * Resolve a door-staff share token. Throws if missing, revoked, or event unavailable.
 */
async function resolveActiveCheckInLink(rawToken) {
  const row = await linkModel.findActiveLinkByToken(rawToken);
  if (!row) {
    throw new ApiError(404, "This check-in link is invalid.");
  }
  if (row.deleted_at) {
    throw new ApiError(404, "This check-in link is invalid.");
  }
  if (Number(row.is_active) !== 1 || row.revoked_at) {
    throw new ApiError(403, "This check-in link has been revoked.");
  }
  if (Number(row.event_organizer_id) !== Number(row.owner_user_id)) {
    // Event ownership moved — do not allow stale staff links.
    throw new ApiError(403, "This check-in link is no longer valid for the event.");
  }
  return row;
}

async function getPublicCheckInLinkInfo(rawToken) {
  const row = await resolveActiveCheckInLink(rawToken);
  return {
    link_id: row.id,
    label: row.label || "Door staff",
    event: {
      id: row.event_id,
      title: row.event_title,
      event_date: row.event_date,
      event_time: row.event_time
    }
  };
}

module.exports = {
  buildCheckInShareUrl,
  listEventCheckInLinks,
  createEventCheckInLink,
  revokeEventCheckInLink,
  activateEventCheckInLink,
  deleteEventCheckInLink,
  resolveActiveCheckInLink,
  getPublicCheckInLinkInfo,
  touchLinkLastUsed: linkModel.touchLinkLastUsed
};
