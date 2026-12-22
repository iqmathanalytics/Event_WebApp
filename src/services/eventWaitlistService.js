const ApiError = require("../utils/ApiError");
const { findEventById } = require("../models/eventModel");
const waitlistModel = require("../models/eventWaitlistModel");
const { getCheckoutTicketLevels } = require("../utils/eventTicketLevels");
const { getEventAvailableDates } = require("../utils/eventSchedule");
const { sendTransactionalEmail, isBrevoConfigured } = require("../utils/emailIntegrations");
const { buildWaitlistConfirmationEmail } = require("../utils/transactionalEmailTemplates");

function toBool(raw, defaultValue = false) {
  if (raw === undefined || raw === null) {
    return defaultValue;
  }
  if (typeof raw === "boolean") {
    return raw;
  }
  return Number(raw) !== 0 && String(raw) !== "0" && String(raw).toLowerCase() !== "false";
}

function eventIsPast(event) {
  const dates = getEventAvailableDates(event);
  if (!dates.length) {
    return false;
  }
  const last = dates[dates.length - 1];
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, "0");
  const dd = String(today.getDate()).padStart(2, "0");
  return last < `${yyyy}-${mm}-${dd}`;
}

function resolveWaitlistTiers(event) {
  const levels = getCheckoutTicketLevels(event);
  if (levels.length) {
    return levels.map((level) => ({
      id: String(level.id),
      name: String(level.name || "Ticket"),
      price: Number(level.price) || 0
    }));
  }
  const price = Number(event?.price);
  return [
    {
      id: "general-admission",
      name: "General Admission",
      price: Number.isFinite(price) && price >= 0 ? price : 0
    }
  ];
}

async function joinEventWaitlist(eventId, payload) {
  const event = await findEventById(eventId);
  if (!event || event.status !== "approved") {
    throw new ApiError(404, "Event not found");
  }
  if (!toBool(event.sold_out, false)) {
    throw new ApiError(400, "This event is not on a waitlist right now.");
  }
  if (eventIsPast(event)) {
    throw new ApiError(400, "This event has already taken place.");
  }

  const name = String(payload.name || "").trim();
  const email = String(payload.email || "")
    .trim()
    .toLowerCase();
  const ticketLevelId = String(payload.ticket_level_id || "").trim();
  const ticketsNeeded = Number(payload.tickets_needed ?? 1);
  if (name.length < 2) {
    throw new ApiError(400, "Enter your name.");
  }
  if (!email) {
    throw new ApiError(400, "Enter a valid email.");
  }
  if (!Number.isInteger(ticketsNeeded) || ticketsNeeded < 1 || ticketsNeeded > 10) {
    throw new ApiError(400, "Choose between 1 and 10 tickets.");
  }

  const tiers = resolveWaitlistTiers(event);
  const tier = tiers.find((row) => String(row.id) === ticketLevelId);
  if (!tier) {
    throw new ApiError(400, "Choose a ticket tier from this event.");
  }

  const existing = await waitlistModel.findWaitlistEntry(eventId, email);
  if (existing) {
    throw new ApiError(
      409,
      "You're already on the waitlist for this event. We'll keep your original request."
    );
  }

  let entry;
  try {
    entry = await waitlistModel.insertWaitlistEntry({
      eventId,
      name,
      email,
      ticketLevelId: tier.id,
      ticketLevelName: tier.name,
      ticketsNeeded
    });
  } catch (err) {
    if (err?.code === "ER_DUP_ENTRY") {
      throw new ApiError(
        409,
        "You're already on the waitlist for this event. We'll keep your original request."
      );
    }
    throw err;
  }

  let emailSent = false;
  let emailSkipped = false;
  if (!isBrevoConfigured()) {
    emailSkipped = true;
  } else {
    try {
      const mail = buildWaitlistConfirmationEmail({
        guestName: name,
        event,
        ticketLevelName: tier.name,
        ticketsNeeded
      });
      const result = await sendTransactionalEmail({
        to: email,
        subject: mail.subject,
        html: mail.html,
        text: mail.text
      });
      emailSent = Boolean(result?.sent);
    } catch (_err) {
      emailSent = false;
    }
  }

  if (entry?.id) {
    await waitlistModel.markWaitlistEmailSent(entry.id, emailSent);
  }

  return {
    id: entry?.id || null,
    event_id: eventId,
    name,
    email,
    ticket_level_id: tier.id,
    ticket_level_name: tier.name,
    tickets_needed: ticketsNeeded,
    email_sent: emailSent,
    email_skipped: emailSkipped
  };
}

async function listEventWaitlist(ownerUserId, eventId) {
  const event = await findEventById(eventId);
  if (!event) {
    throw new ApiError(404, "Event not found");
  }
  if (Number(event.organizer_id) !== Number(ownerUserId)) {
    throw new ApiError(403, "You can only view the waitlist for your own events.");
  }
  const rows = await waitlistModel.listWaitlistForEvent(eventId);
  return {
    event_id: event.id,
    event_title: event.title,
    sold_out: toBool(event.sold_out, false),
    count: rows.length,
    entries: rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      ticket_level_id: row.ticket_level_id,
      ticket_level_name: row.ticket_level_name,
      tickets_needed: Number(row.tickets_needed) || 1,
      email_sent: toBool(row.email_sent, false),
      created_at: row.created_at,
      updated_at: row.updated_at
    }))
  };
}

module.exports = {
  joinEventWaitlist,
  listEventWaitlist,
  resolveWaitlistTiers
};
