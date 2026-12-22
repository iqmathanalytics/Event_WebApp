const ApiError = require("../utils/ApiError");
const { findEventById } = require("../models/eventModel");
const presaleModel = require("../models/eventPresaleModel");
const { listCitiesByIds } = require("../models/cityModel");
const { getCheckoutTicketLevels } = require("../utils/eventTicketLevels");
const { getEventAvailableDates } = require("../utils/eventSchedule");
const { sendTransactionalEmail, isBrevoConfigured } = require("../utils/emailIntegrations");
const { buildPresaleConfirmationEmail } = require("../utils/transactionalEmailTemplates");
const { parsePreSaleCityIds, toBool } = require("../utils/eventPreSale");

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

function resolvePresaleTiers(event) {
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

async function resolvePresaleCities(event) {
  const ids = parsePreSaleCityIds(event?.pre_sale_city_ids);
  const fallbackId = Number(event?.city_id);
  const cityIds = ids.length ? ids : Number.isFinite(fallbackId) && fallbackId > 0 ? [fallbackId] : [];
  const rows = await listCitiesByIds(cityIds);
  return rows.map((row) => ({
    id: Number(row.id),
    name: String(row.name || "City"),
    state: row.state ? String(row.state) : "",
    label: row.state ? `${row.name}, ${row.state}` : String(row.name || "City")
  }));
}

async function joinEventPresale(eventId, payload) {
  const event = await findEventById(eventId);
  if (!event || event.status !== "approved") {
    throw new ApiError(404, "Event not found");
  }
  if (!toBool(event.pre_sale, false)) {
    throw new ApiError(400, "This event is not on pre-sale right now.");
  }
  if (eventIsPast(event)) {
    throw new ApiError(400, "This event has already taken place.");
  }

  const name = String(payload.name || "").trim();
  const email = String(payload.email || "")
    .trim()
    .toLowerCase();
  const cityId = Number(payload.city_id);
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

  const cities = await resolvePresaleCities(event);
  const city = cities.find((row) => Number(row.id) === cityId);
  if (!city) {
    throw new ApiError(400, "Choose a city from this event.");
  }

  // The pre-sale form no longer asks for a ticket tier. Older clients may still send one.
  const tiers = resolvePresaleTiers(event);
  const matchedTier = ticketLevelId
    ? tiers.find((row) => String(row.id) === ticketLevelId)
    : null;
  const tier = matchedTier || { id: "not-specified", name: "Any ticket" };

  const existing = await presaleModel.findPresaleEntry(eventId, email);
  if (existing) {
    throw new ApiError(
      409,
      "You're already on the pre-sale list for this event. We'll keep your original request."
    );
  }

  let entry;
  try {
    entry = await presaleModel.insertPresaleEntry({
      eventId,
      name,
      email,
      cityId: city.id,
      cityName: city.label,
      ticketLevelId: tier.id,
      ticketLevelName: tier.name,
      ticketsNeeded
    });
  } catch (err) {
    if (err?.code === "ER_DUP_ENTRY") {
      throw new ApiError(
        409,
        "You're already on the pre-sale list for this event. We'll keep your original request."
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
      const mail = buildPresaleConfirmationEmail({
        guestName: name,
        event,
        cityLabel: city.label,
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
    await presaleModel.markPresaleEmailSent(entry.id, emailSent);
  }

  return {
    id: entry?.id || null,
    event_id: eventId,
    name,
    email,
    city_id: city.id,
    city_name: city.label,
    ticket_level_id: tier.id,
    ticket_level_name: tier.name,
    tickets_needed: ticketsNeeded,
    email_sent: emailSent,
    email_skipped: emailSkipped
  };
}

async function listEventPresale(ownerUserId, eventId) {
  const event = await findEventById(eventId);
  if (!event) {
    throw new ApiError(404, "Event not found");
  }
  if (Number(event.organizer_id) !== Number(ownerUserId)) {
    throw new ApiError(403, "You can only view pre-sale entries for your own events.");
  }
  const rows = await presaleModel.listPresaleForEvent(eventId);
  return {
    event_id: event.id,
    event_title: event.title,
    pre_sale: toBool(event.pre_sale, false),
    count: rows.length,
    entries: rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      city_id: row.city_id,
      city_name: row.city_name,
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
  joinEventPresale,
  listEventPresale,
  resolvePresaleCities,
  resolvePresaleTiers
};
