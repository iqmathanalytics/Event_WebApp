const pool = require("../config/db").pool;

async function findWaitlistEntry(eventId, email) {
  const [rows] = await pool.query(
    `SELECT id, event_id, name, email, ticket_level_id, ticket_level_name, tickets_needed, email_sent, created_at, updated_at
     FROM event_waitlist_entries
     WHERE event_id = ? AND email = ?
     LIMIT 1`,
    [eventId, email]
  );
  return rows[0] || null;
}

async function insertWaitlistEntry({ eventId, name, email, ticketLevelId, ticketLevelName, ticketsNeeded }) {
  await pool.query(
    `INSERT INTO event_waitlist_entries
      (event_id, name, email, ticket_level_id, ticket_level_name, tickets_needed)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [eventId, name, email, ticketLevelId, ticketLevelName, ticketsNeeded]
  );
  return findWaitlistEntry(eventId, email);
}

async function markWaitlistEmailSent(id, sent) {
  await pool.query(`UPDATE event_waitlist_entries SET email_sent = ? WHERE id = ?`, [
    sent ? 1 : 0,
    id
  ]);
}

async function listWaitlistForEvent(eventId) {
  const [rows] = await pool.query(
    `SELECT id, event_id, name, email, ticket_level_id, ticket_level_name, tickets_needed, email_sent, created_at, updated_at
     FROM event_waitlist_entries
     WHERE event_id = ?
     ORDER BY created_at DESC, id DESC`,
    [eventId]
  );
  return rows;
}

module.exports = {
  findWaitlistEntry,
  insertWaitlistEntry,
  markWaitlistEmailSent,
  listWaitlistForEvent
};
