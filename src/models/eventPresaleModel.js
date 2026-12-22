const pool = require("../config/db").pool;

async function findPresaleEntry(eventId, email) {
  const [rows] = await pool.query(
    `SELECT id, event_id, name, email, city_id, city_name, ticket_level_id, ticket_level_name, tickets_needed, email_sent, created_at, updated_at
     FROM event_presale_entries
     WHERE event_id = ? AND email = ?
     LIMIT 1`,
    [eventId, email]
  );
  return rows[0] || null;
}

async function insertPresaleEntry({
  eventId,
  name,
  email,
  cityId,
  cityName,
  ticketLevelId,
  ticketLevelName,
  ticketsNeeded
}) {
  const [result] = await pool.query(
    `INSERT INTO event_presale_entries
      (event_id, name, email, city_id, city_name, ticket_level_id, ticket_level_name, tickets_needed)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [eventId, name, email, cityId, cityName, ticketLevelId, ticketLevelName, ticketsNeeded]
  );
  return findPresaleEntry(eventId, email).then((row) => row || { id: result.insertId });
}

async function markPresaleEmailSent(id, sent) {
  await pool.query(`UPDATE event_presale_entries SET email_sent = ? WHERE id = ?`, [sent ? 1 : 0, id]);
}

async function listPresaleForEvent(eventId) {
  const [rows] = await pool.query(
    `SELECT id, event_id, name, email, city_id, city_name, ticket_level_id, ticket_level_name, tickets_needed, email_sent, created_at, updated_at
     FROM event_presale_entries
     WHERE event_id = ?
     ORDER BY created_at DESC, id DESC`,
    [eventId]
  );
  return rows;
}

module.exports = {
  findPresaleEntry,
  insertPresaleEntry,
  markPresaleEmailSent,
  listPresaleForEvent
};
