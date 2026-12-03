const crypto = require("crypto");
const { pool } = require("../config/db");

const MAX_LINKS_PER_EVENT = 20;

function generateCheckInLinkToken() {
  return crypto.randomBytes(32).toString("hex");
}

function normalizeLabel(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 120);
}

/** Includes soft-deleted rows — quota must not free up on delete. */
async function countLinksForEvent(eventId, conn) {
  const runner = conn || pool;
  const [rows] = await runner.query(
    `SELECT COUNT(*) AS total FROM event_check_in_links WHERE event_id = ?`,
    [eventId]
  );
  return Number(rows[0]?.total || 0);
}

async function listLinksForOwner(eventId, ownerUserId, conn) {
  const runner = conn || pool;
  const [rows] = await runner.query(
    `SELECT id, event_id, owner_user_id, label, token, is_active, revoked_at, deleted_at, last_used_at, created_at
     FROM event_check_in_links
     WHERE event_id = ? AND owner_user_id = ? AND deleted_at IS NULL
     ORDER BY created_at DESC, id DESC`,
    [eventId, ownerUserId]
  );
  return rows;
}

async function findLinkByIdForOwner(linkId, ownerUserId, conn) {
  const runner = conn || pool;
  const [rows] = await runner.query(
    `SELECT id, event_id, owner_user_id, label, token, is_active, revoked_at, deleted_at, last_used_at, created_at
     FROM event_check_in_links
     WHERE id = ? AND owner_user_id = ? AND deleted_at IS NULL
     LIMIT 1`,
    [linkId, ownerUserId]
  );
  return rows[0] || null;
}

async function findActiveLinkByToken(token, conn) {
  const runner = conn || pool;
  const raw = String(token || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(raw)) {
    return null;
  }
  const [rows] = await runner.query(
    `SELECT l.id,
            l.event_id,
            l.owner_user_id,
            l.label,
            l.token,
            l.is_active,
            l.revoked_at,
            l.deleted_at,
            l.last_used_at,
            l.created_at,
            e.title AS event_title,
            e.event_date,
            e.event_time,
            e.organizer_id AS event_organizer_id,
            e.status AS event_status
     FROM event_check_in_links l
     INNER JOIN events e ON e.id = l.event_id
     WHERE l.token = ?
       AND l.deleted_at IS NULL
     LIMIT 1`,
    [raw]
  );
  return rows[0] || null;
}

async function createLink({ eventId, ownerUserId, label }, conn) {
  const runner = conn || pool;
  const token = generateCheckInLinkToken();
  const cleanLabel = normalizeLabel(label);
  const [result] = await runner.query(
    `INSERT INTO event_check_in_links
       (event_id, owner_user_id, label, token, is_active, created_at)
     VALUES (?, ?, ?, ?, 1, NOW())`,
    [eventId, ownerUserId, cleanLabel, token]
  );
  return {
    id: result.insertId,
    event_id: eventId,
    owner_user_id: ownerUserId,
    label: cleanLabel,
    token,
    is_active: 1,
    revoked_at: null,
    deleted_at: null,
    last_used_at: null,
    created_at: new Date()
  };
}

async function revokeLink(linkId, ownerUserId, conn) {
  const runner = conn || pool;
  const [result] = await runner.query(
    `UPDATE event_check_in_links
     SET is_active = 0,
         revoked_at = COALESCE(revoked_at, NOW())
     WHERE id = ?
       AND owner_user_id = ?
       AND deleted_at IS NULL
       AND (is_active = 1 OR revoked_at IS NULL)`,
    [linkId, ownerUserId]
  );
  return result.affectedRows > 0;
}

async function activateLink(linkId, ownerUserId, conn) {
  const runner = conn || pool;
  const [result] = await runner.query(
    `UPDATE event_check_in_links
     SET is_active = 1,
         revoked_at = NULL
     WHERE id = ? AND owner_user_id = ? AND deleted_at IS NULL`,
    [linkId, ownerUserId]
  );
  return result.affectedRows > 0;
}

/**
 * Soft-delete a revoked link. Row stays so the event link quota is unchanged.
 */
async function softDeleteRevokedLink(linkId, ownerUserId, conn) {
  const runner = conn || pool;
  const [result] = await runner.query(
    `UPDATE event_check_in_links
     SET deleted_at = NOW(),
         is_active = 0,
         revoked_at = COALESCE(revoked_at, NOW())
     WHERE id = ?
       AND owner_user_id = ?
       AND deleted_at IS NULL
       AND (is_active = 0 OR revoked_at IS NOT NULL)`,
    [linkId, ownerUserId]
  );
  return result.affectedRows > 0;
}

async function touchLinkLastUsed(linkId, conn) {
  const runner = conn || pool;
  await runner.query(
    `UPDATE event_check_in_links
     SET last_used_at = NOW()
     WHERE id = ? AND deleted_at IS NULL`,
    [linkId]
  );
}

module.exports = {
  MAX_LINKS_PER_EVENT,
  generateCheckInLinkToken,
  normalizeLabel,
  countLinksForEvent,
  listLinksForOwner,
  findLinkByIdForOwner,
  findActiveLinkByToken,
  createLink,
  revokeLink,
  activateLink,
  softDeleteRevokedLink,
  touchLinkLastUsed
};
