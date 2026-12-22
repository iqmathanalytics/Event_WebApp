const { pool } = require("../config/db");
const ApiError = require("../utils/ApiError");
const { getDateRange, getMonthRange } = require("../utils/dateRange");
const bcrypt = require("bcryptjs");
const {
  findUserByEmail,
  createUser,
  findUserById,
  listAllUsers,
  listUsersByRole,
  listUsersByOrganizerEnabled,
  updateUserCapabilitiesById,
  enableOrganizerById,
  deactivateUserById,
  activateUserById,
  deleteUserById
} = require("../models/userModel");
const { getPagination } = require("../utils/pagination");
const {
  listSubscribersPaginated,
  getAllSubscribersForExport,
  deleteSubscriberByEmail,
  deleteSubscriberById
} = require("../models/newsletterModel");
const { listMessagesPaginated, getAllMessagesForExport } = require("../models/contactModel");
const {
  syncMailchimpSubscriber,
  isMailchimpConfigured,
  sendTransactionalEmail
} = require("../utils/emailIntegrations");
const { buildApprovalEmail } = require("../utils/transactionalEmailTemplates");
const {
  listAdminNotifications,
  countUnreadAdminNotifications,
  markAllAdminNotificationsRead,
  purgeReadNotificationsOlderThan,
  deleteAdminNotificationById
} = require("../models/adminModel");
const { normalizeTicketSalesMode } = require("../utils/eventTicketSalesMode");
const { findEventById, normalizeEventRow } = require("../models/eventModel");
const { promoVideoUrlsDbValue } = require("../utils/youtubeVideo");
const { sanitizeEventDescription } = require("../utils/sanitizeRichText");
const { sqlAssignFragment } = require("../utils/jsonDb");

async function getModerationQueue() {
  const [rows] = await pool.query(
    `SELECT id, title, city_id, category_id, organizer_id, status, created_at
     FROM events
     WHERE status = 'pending'
     ORDER BY created_at ASC`
  );
  return rows;
}

function buildDateClause({ dateStart, dateEnd, monthStart, monthEnd, column, values, conditions }) {
  if (dateStart && dateEnd) {
    conditions.push(`${column} >= ? AND ${column} < ?`);
    values.push(dateStart, dateEnd);
    return;
  }
  if (monthStart && monthEnd) {
    conditions.push(`${column} >= ? AND ${column} < ?`);
    values.push(monthStart, monthEnd);
  }
}

async function getAnalytics(filters = {}) {
  const { dateStart, dateEnd } = getDateRange(filters.date || null);
  const { monthStart, monthEnd } = getMonthRange(filters.month || null);
  const cityId = filters.city ? Number(filters.city) : null;
  const categoryId = filters.category ? Number(filters.category) : null;

  const userConditions = [];
  const userValues = [];
  buildDateClause({
    dateStart,
    dateEnd,
    monthStart,
    monthEnd,
    column: "created_at",
    values: userValues,
    conditions: userConditions
  });
  const userWhere = userConditions.length ? `WHERE ${userConditions.join(" AND ")}` : "";
  const [[users]] = await pool.query(`SELECT COUNT(*) AS total_users FROM users ${userWhere}`, userValues);

  const eventConditions = [];
  const eventValues = [];
  if (cityId) {
    eventConditions.push("city_id = ?");
    eventValues.push(cityId);
  }
  if (categoryId) {
    eventConditions.push("category_id = ?");
    eventValues.push(categoryId);
  }
  buildDateClause({
    dateStart,
    dateEnd,
    monthStart,
    monthEnd,
    column: "created_at",
    values: eventValues,
    conditions: eventConditions
  });
  const eventWhere = eventConditions.length ? `WHERE ${eventConditions.join(" AND ")}` : "";

  const [[events]] = await pool.query(`SELECT COUNT(*) AS total_events FROM events ${eventWhere}`, eventValues);
  const [[pendingEvents]] = await pool.query(
    `SELECT COUNT(*) AS pending_events FROM events ${eventWhere ? `${eventWhere} AND` : "WHERE"} status = 'pending'`,
    eventValues
  );

  const dealConditions = ["status = 'approved'", "expiry_date >= CURDATE()"];
  const dealValues = [];
  if (cityId) {
    dealConditions.push("city_id = ?");
    dealValues.push(cityId);
  }
  if (categoryId) {
    dealConditions.push("category_id = ?");
    dealValues.push(categoryId);
  }
  buildDateClause({
    dateStart,
    dateEnd,
    monthStart,
    monthEnd,
    column: "created_at",
    values: dealValues,
    conditions: dealConditions
  });
  const [[activeDeals]] = await pool.query(
    `SELECT COUNT(*) AS active_deals FROM deals WHERE ${dealConditions.join(" AND ")}`,
    dealValues
  );
  const influencerConditions = ["status = 'approved'"];
  const influencerValues = [];
  if (cityId) {
    influencerConditions.push("city_id = ?");
    influencerValues.push(cityId);
  }
  if (categoryId) {
    influencerConditions.push("category_id = ?");
    influencerValues.push(categoryId);
  }
  buildDateClause({
    dateStart,
    dateEnd,
    monthStart,
    monthEnd,
    column: "created_at",
    values: influencerValues,
    conditions: influencerConditions
  });
  const [[totalInfluencers]] = await pool.query(
    `SELECT COUNT(*) AS total_influencers FROM influencers WHERE ${influencerConditions.join(" AND ")}`,
    influencerValues
  );

  return {
    total_users: users.total_users,
    total_events: events.total_events,
    pending_events: pendingEvents.pending_events,
    active_deals: activeDeals.active_deals,
    total_influencers: totalInfluencers.total_influencers
  };
}

function resolveTable(type) {
  const mapping = {
    events: "events",
    deals: "deals",
    influencers: "influencers",
    dealers: "dealer_profiles"
  };
  const table = mapping[type];
  if (!table) {
    throw new ApiError(400, "Invalid listing type");
  }
  return table;
}

function formatDateYmd(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return "";
  }
  return raw.slice(0, 10);
}

function formatTimeHm(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return "";
  }
  return raw.slice(0, 5);
}

async function getApprovalEmailContext({ type, id }) {
  if (type === "events") {
    const [rows] = await pool.query(
      `SELECT e.title, e.event_date, e.event_time, e.venue_name, e.venue_address, c.name AS city_name,
              u.email AS recipient_email, u.name AS recipient_name
       FROM events e
       LEFT JOIN cities c ON c.id = e.city_id
       LEFT JOIN users u ON u.id = e.organizer_id
       WHERE e.id = ?
       LIMIT 1`,
      [id]
    );
    const row = rows[0];
    if (!row?.recipient_email) return null;
    return {
      recipientEmail: row.recipient_email,
      recipientName: row.recipient_name || "",
      listingType: "events",
      title: row.title || "",
      details: [
        { label: "City", value: row.city_name || "N/A" },
        { label: "Date", value: formatDateYmd(row.event_date) || "N/A" },
        { label: "Time", value: formatTimeHm(row.event_time) || "N/A" },
        { label: "Venue", value: row.venue_name || row.venue_address || "N/A" }
      ]
    };
  }

  if (type === "deals") {
    const [rows] = await pool.query(
      `SELECT d.title, d.provider_name, d.expiry_date, c.name AS city_name,
              u.email AS recipient_email, u.name AS recipient_name
       FROM deals d
       LEFT JOIN cities c ON c.id = d.city_id
       LEFT JOIN users u ON u.id = d.created_by
       WHERE d.id = ?
       LIMIT 1`,
      [id]
    );
    const row = rows[0];
    if (!row?.recipient_email) return null;
    return {
      recipientEmail: row.recipient_email,
      recipientName: row.recipient_name || "",
      listingType: "deals",
      title: row.title || "",
      details: [
        { label: "Business", value: row.provider_name || "N/A" },
        { label: "City", value: row.city_name || "N/A" },
        { label: "Valid Until", value: formatDateYmd(row.expiry_date) || "N/A" }
      ]
    };
  }

  if (type === "influencers") {
    const [rows] = await pool.query(
      `SELECT i.name, c.name AS city_name, cat.name AS category_name,
              COALESCE(NULLIF(i.contact_email, ''), u.email) AS recipient_email,
              u.name AS recipient_name
       FROM influencers i
       LEFT JOIN cities c ON c.id = i.city_id
       LEFT JOIN categories cat ON cat.id = i.category_id
       LEFT JOIN users u ON u.id = i.created_by
       WHERE i.id = ?
       LIMIT 1`,
      [id]
    );
    const row = rows[0];
    if (!row?.recipient_email) return null;
    return {
      recipientEmail: row.recipient_email,
      recipientName: row.recipient_name || "",
      listingType: "influencers",
      title: row.name || "",
      details: [
        { label: "City", value: row.city_name || "N/A" },
        { label: "Category", value: row.category_name || "N/A" }
      ]
    };
  }

  return null;
}

async function listListings({ type, status, city, category, date, month, id }) {
  const table = resolveTable(type);
  const listingId = id != null && String(id).trim() !== "" ? Number(id) : NaN;
  const narrowById = Number.isFinite(listingId) && listingId > 0;

  if (narrowById && table === "events") {
    const ev = await findEventById(listingId);
    if (!ev) {
      return [];
    }
    const [[cityRows], [catRows]] = await Promise.all([
      pool.query("SELECT name FROM cities WHERE id = ? LIMIT 1", [ev.city_id]),
      pool.query("SELECT name FROM categories WHERE id = ? LIMIT 1", [ev.category_id])
    ]);
    return [
      {
        ...ev,
        city_name: cityRows[0]?.name ?? null,
        category_name: catRows[0]?.name ?? null
      }
    ];
  }

  const { dateStart, dateEnd } = getDateRange(date || null);
  const { monthStart, monthEnd } = getMonthRange(month || null);
  const values = [];
  const conditions = [];

  if (narrowById) {
    conditions.push("t.id = ?");
    values.push(listingId);
  } else {
    if (status) {
      conditions.push("t.status = ?");
      values.push(status);
    }
    if (city) {
      conditions.push("t.city_id = ?");
      values.push(Number(city));
    }
    if (category) {
      conditions.push("t.category_id = ?");
      values.push(Number(category));
    }
    if (table === "events" && date) {
      conditions.push("t.event_date = ?");
      values.push(date);
    } else if (table === "deals" && date) {
      conditions.push("t.expiry_date = ?");
      values.push(date);
    } else if (dateStart && dateEnd) {
      conditions.push("t.created_at >= ? AND t.created_at < ?");
      values.push(dateStart, dateEnd);
    }
    if (table === "events" && monthStart && monthEnd) {
      conditions.push("t.event_date >= ? AND t.event_date < ?");
      values.push(monthStart, monthEnd);
    } else if (table === "deals" && monthStart && monthEnd) {
      conditions.push("t.expiry_date >= ? AND t.expiry_date < ?");
      values.push(monthStart, monthEnd);
    } else if (monthStart && monthEnd) {
      conditions.push("t.created_at >= ? AND t.created_at < ?");
      values.push(monthStart, monthEnd);
    }
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = narrowById ? 1 : 500;

  const [rows] = await pool.query(
    `SELECT t.*, c.name AS city_name, cat.name AS category_name
     FROM ${table} t
     LEFT JOIN cities c ON c.id = t.city_id
     LEFT JOIN categories cat ON cat.id = t.category_id
     ${whereClause}
     ORDER BY t.created_at DESC
     LIMIT ${limit}`,
    values
  );
  if (table === "events") {
    return rows.map((row) => normalizeEventRow(row));
  }
  return rows;
}

async function getListingById({ type, id }) {
  const table = resolveTable(type);
  if (table === "events") {
    const ev = await findEventById(id);
    if (!ev) {
      return null;
    }
    const { attachEventSeatAvailability } = require("../utils/eventSeats");
    const { attachTicketLevelAvailability } = require("../utils/eventTicketLevelAvailability");
    const withSeats = await attachTicketLevelAvailability(await attachEventSeatAvailability(ev));
    const [[cityRows], [catRows]] = await Promise.all([
      pool.query("SELECT name FROM cities WHERE id = ? LIMIT 1", [ev.city_id]),
      pool.query("SELECT name FROM categories WHERE id = ? LIMIT 1", [ev.category_id])
    ]);
    return {
      ...withSeats,
      city_name: cityRows[0]?.name ?? null,
      category_name: catRows[0]?.name ?? null
    };
  }

  const [rows] = await pool.query(
    `SELECT t.*, c.name AS city_name, cat.name AS category_name
     FROM ${table} t
     LEFT JOIN cities c ON c.id = t.city_id
     LEFT JOIN categories cat ON cat.id = t.category_id
     WHERE t.id = ?
     LIMIT 1`,
    [id]
  );
  return rows[0] || null;
}

async function updateListingStatus({ type, id, status, note, adminId }) {
  const table = resolveTable(type);
  if (table === "events") {
    const [result] = await pool.query(
      `UPDATE events
       SET status = ?, reviewed_by = ?, reviewed_at = NOW(), review_note = ?, updated_at = NOW()
       WHERE id = ?`,
      [status, adminId, note || null, id]
    );
    const updated = result.affectedRows > 0;
    if (updated && status === "approved") {
      // Hosting an approved event unlocks organizer dashboard tools.
      try {
        const event = await findEventById(id);
        if (event?.organizer_id) {
          await enableOrganizerById(event.organizer_id);
        }
      } catch (_err) {
        /* never block approval */
      }
      const emailContext = await getApprovalEmailContext({ type, id });
      if (emailContext?.recipientEmail) {
        const emailPayload = buildApprovalEmail({
          listingType: emailContext.listingType,
          recipientName: emailContext.recipientName,
          title: emailContext.title,
          details: emailContext.details,
          reviewNote: note || ""
        });
        await sendTransactionalEmail({
          to: emailContext.recipientEmail,
          subject: emailPayload.subject,
          text: emailPayload.text,
          html: emailPayload.html
        }).catch(() => {});
      }
    }
    return updated;
  }

  const [result] = await pool.query(
    `UPDATE ${table}
     SET status = ?, review_note = ?, updated_at = NOW()
     WHERE id = ?`,
    [status, note || null, id]
  ).catch(async (err) => {
    if (err?.code !== "ER_BAD_FIELD_ERROR") {
      throw err;
    }
    return pool.query(
      `UPDATE ${table}
       SET status = ?, updated_at = NOW()
       WHERE id = ?`,
      [status, id]
    );
  });
  const updated = result.affectedRows > 0;
  if (updated && status === "approved") {
    const emailContext = await getApprovalEmailContext({ type, id });
    if (emailContext?.recipientEmail) {
      const emailPayload = buildApprovalEmail({
        listingType: emailContext.listingType,
        recipientName: emailContext.recipientName,
        title: emailContext.title,
        details: emailContext.details,
        reviewNote: note || ""
      });
      await sendTransactionalEmail({
        to: emailContext.recipientEmail,
        subject: emailPayload.subject,
        text: emailPayload.text,
        html: emailPayload.html
      }).catch(() => {});
    }
  }
  return updated;
}

function resolveEditableColumns(type) {
  const mapping = {
    events: [
      "title",
      "description",
      "city_id",
      "category_id",
      "price",
      "event_date",
      "event_time",
      "schedule_type",
      "event_start_date",
      "event_end_date",
      "event_dates",
      "venue",
      "venue_name",
      "venue_address",
      "google_maps_link",
      "ticket_link",
      "ticket_sales_mode",
      "total_seats",
      "image_url",
      "gallery_image_urls",
      "promo_video_urls",
      "duration_hours",
      "duration_minutes",
      "age_limit",
      "languages",
      "genres",
      "event_highlights",
      "one_of_a_kind_manual",
      "price_per_day",
      "is_yay_deal_event",
      "deal_event_discount_code",
      "ticket_levels",
      "ticket_levels_json",
      "ticket_tiers_sort",
      "service_fee_enabled",
      "service_fee_type",
      "service_fee_value",
      "platform_fee_enabled",
      "platform_fee_type",
      "platform_fee_value",
      "vendor_code_enabled",
      "vendor_code",
      "vendor_discount_type",
      "vendor_discount_value",
      "vendor_link_waive_fees",
      "vendor_link_flat_discount",
      "vendor_link_flat_discount_type",
      "coupon_codes_enabled",
      "show_on_events_page"
    ],
    deals: ["title", "description", "city_id", "category_id", "original_price", "discounted_price", "expiry_date"],
    influencers: [
      "name",
      "bio",
      "city_id",
      "category_id",
      "contact_email",
      "profile_image_url",
      "social_links",
      "youtube_subscribers_count"
    ],
    dealers: [
      "name",
      "business_email",
      "business_mobile",
      "location_text",
      "city_id",
      "category_id",
      "bio",
      "website_or_social_link",
      "profile_image_url"
    ]
  };
  return mapping[type] || [];
}

async function editListing({ type, id, payload }) {
  const table = resolveTable(type);
  const allowedColumns = resolveEditableColumns(type);

  let normalizedPayload = payload;

  // Influencer social links are stored inside `social_links` (JSON column).
  // Admin UI edits `instagram`/`facebook`/`youtube`, so we map them into `social_links` here.
  if (
    type === "influencers" &&
    (Object.prototype.hasOwnProperty.call(payload, "instagram") ||
      Object.prototype.hasOwnProperty.call(payload, "facebook") ||
      Object.prototype.hasOwnProperty.call(payload, "youtube"))
  ) {
    const hasInstagram = Object.prototype.hasOwnProperty.call(payload, "instagram");
    const hasFacebook = Object.prototype.hasOwnProperty.call(payload, "facebook");
    const hasYoutube = Object.prototype.hasOwnProperty.call(payload, "youtube");

    const [rows] = await pool.query(`SELECT social_links FROM influencers WHERE id = ? LIMIT 1`, [id]);
    const existingRaw = rows?.[0]?.social_links;

    let existingLinks = {};
    if (existingRaw && typeof existingRaw === "string") {
      try {
        existingLinks = JSON.parse(existingRaw) || {};
      } catch (_err) {
        existingLinks = {};
      }
    } else if (existingRaw && typeof existingRaw === "object") {
      existingLinks = existingRaw;
    }

    const instagramValue = hasInstagram ? payload.instagram : existingLinks.instagram || "";
    const facebookValue = hasFacebook ? payload.facebook : existingLinks.facebook || "";
    const youtubeValue = hasYoutube ? payload.youtube : existingLinks.youtube || "";

    normalizedPayload = {
      ...payload,
      social_links: JSON.stringify({
        instagram: String(instagramValue || "").trim(),
        facebook: String(facebookValue || "").trim(),
        youtube: String(youtubeValue || "").trim()
      })
    };

    // Remove keys not present as DB columns.
    delete normalizedPayload.instagram;
    delete normalizedPayload.facebook;
    delete normalizedPayload.youtube;
  }

  const entries = Object.entries(normalizedPayload).filter(
    ([key, value]) => allowedColumns.includes(key) && value !== undefined
  );

  if (!entries.length) {
    throw new ApiError(400, "No editable fields provided");
  }

  const mappedEntries = entries.map(([key, value]) => {
    if (table === "events") {
      if (key === "description") {
        return [key, sanitizeEventDescription(value)];
      }
      if (key === "event_dates" && Array.isArray(value)) {
        return ["event_dates_json", JSON.stringify(value)];
      }
      if (key === "event_highlights" && Array.isArray(value)) {
        return ["event_highlights", JSON.stringify(value)];
      }
      if (key === "price_per_day") {
        return ["price", value];
      }
      if (key === "is_yay_deal_event") {
        return [key, value === true || value === 1 || String(value) === "1" ? 1 : 0];
      }
      if (key === "deal_event_discount_code") {
        return [key, value == null || value === "" ? null : String(value).trim()];
      }
      if (key === "ticket_levels_json" && Object.prototype.hasOwnProperty.call(normalizedPayload, "ticket_levels")) {
        return null;
      }
      if (key === "ticket_levels" || key === "ticket_levels_json") {
        const { normalizeTicketLevelsInput } = require("../utils/eventTicketLevels");
        const levels = normalizeTicketLevelsInput(value);
        return ["ticket_levels_json", levels.length ? JSON.stringify(levels) : null];
      }
      if (key === "ticket_tiers_sort") {
        const { normalizeTicketTiersSort } = require("../utils/eventTicketLevels");
        return [key, normalizeTicketTiersSort(value)];
      }
      if (
        key === "service_fee_enabled" ||
        key === "platform_fee_enabled" ||
        key === "vendor_code_enabled" ||
        key === "vendor_link_waive_fees" ||
        key === "coupon_codes_enabled" ||
        key === "show_on_events_page"
      ) {
        const defaultOn = key === "coupon_codes_enabled" || key === "show_on_events_page";
        if (value === true || value === 1 || String(value) === "1") {
          return [key, 1];
        }
        if (value === false || value === 0 || String(value) === "0") {
          return [key, 0];
        }
        return [key, defaultOn ? 1 : 0];
      }
      if (key === "service_fee_type") {
        return [key, String(value || "percent").toLowerCase() === "fixed" ? "fixed" : "percent"];
      }
      if (key === "platform_fee_type") {
        const type = String(value || "percent").toLowerCase();
        if (type === "fixed") {
          return [key, "fixed"];
        }
        if (type === "fixed_per_seat") {
          return [key, "fixed_per_seat"];
        }
        return [key, "percent"];
      }
      if (key === "service_fee_value" || key === "platform_fee_value") {
        return [key, Math.max(0, Number(value) || 0)];
      }
      if (key === "vendor_code") {
        return [key, value == null || value === "" ? null : String(value).trim().slice(0, 40)];
      }
      if (key === "vendor_discount_type") {
        return [
          key,
          String(value || "percent").toLowerCase() === "fixed_amount" ? "fixed_amount" : "percent"
        ];
      }
      if (key === "vendor_discount_value" || key === "vendor_link_flat_discount") {
        return [key, Math.max(0, Number(value) || 0)];
      }
      if (key === "vendor_link_flat_discount_type") {
        const t = String(value || "per_booking").toLowerCase();
        return [
          key,
          t === "per_seat" ? "per_seat" : t === "percent" ? "percent" : "per_booking"
        ];
      }
      if (key === "gallery_image_urls") {
        const urls = Array.isArray(value)
          ? value.map((u) => String(u || "").trim()).filter(Boolean)
          : [];
        return [key, urls.length ? JSON.stringify(urls) : null];
      }
      if (key === "promo_video_urls") {
        return [key, promoVideoUrlsDbValue(value)];
      }
      if (key === "ticket_sales_mode") {
        return [key, normalizeTicketSalesMode(value)];
      }
      if (key === "total_seats") {
        const { parseTotalSeats } = require("../utils/eventSeats");
        const mode = normalizedPayload.ticket_sales_mode
          ? normalizeTicketSalesMode(normalizedPayload.ticket_sales_mode)
          : null;
        if (mode === "external") {
          return [key, null];
        }
        return [key, parseTotalSeats(value)];
      }
    }
    return [key, value];
  }).filter(Boolean);

  const setClause = mappedEntries.map(([key]) => sqlAssignFragment(key)).join(", ");
  const values = mappedEntries.map(([, value]) => value);

  const [result] = await pool.query(
    `UPDATE ${table}
     SET ${setClause}, updated_at = NOW()
     WHERE id = ?`,
    [...values, id]
  );
  return result.affectedRows > 0;
}

async function deleteListing({ type, id }) {
  const table = resolveTable(type);
  const [result] = await pool.query(`DELETE FROM ${table} WHERE id = ?`, [id]);
  return result.affectedRows > 0;
}

async function createStaffUser({ name, email, mobile_number, password, role }) {
  if (!["organizer", "admin"].includes(role)) {
    throw new ApiError(400, "Invalid staff role");
  }

  const existing = await findUserByEmail(email);
  if (existing) {
    throw new ApiError(409, "Email already in use");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const { userRole, organizerEnabled } = role === "organizer" ? { userRole: "user", organizerEnabled: true } : { userRole: "admin", organizerEnabled: false };

  const userId = await createUser({
    name,
    email,
    mobileNumber: mobile_number,
    passwordHash,
    role: userRole,
    organizerEnabled
  });

  return { userId };
}

async function fetchTeamUsers(role) {
  if (!["organizer", "admin"].includes(role)) {
    throw new ApiError(400, "Invalid role");
  }
  if (role === "admin") {
    return listUsersByRole("admin");
  }
  return listUsersByOrganizerEnabled();
}

async function fetchAllUsers() {
  return listAllUsers();
}

async function deactivateAccount(userId) {
  const updated = await deactivateUserById(userId);
  if (!updated) {
    throw new ApiError(404, "User not found");
  }
}

async function activateAccount(userId) {
  const updated = await activateUserById(userId);
  if (!updated) {
    throw new ApiError(404, "User not found");
  }
}

function isForeignKeyViolation(err) {
  return (
    err?.code === "ER_ROW_IS_REFERENCED" ||
    err?.code === "ER_ROW_IS_REFERENCED_2" ||
    err?.errno === 1451 ||
    err?.errno === 1217
  );
}

async function removeUserAccount(userId) {
  if (Number(userId) === 1) {
    throw new ApiError(400, "Master admin account cannot be deleted");
  }
  const target = await findUserById(userId);
  if (!target) {
    throw new ApiError(404, "User not found");
  }

  try {
    const deleted = await deleteUserById(userId);
    if (!deleted) {
      throw new ApiError(404, "User not found");
    }
  } catch (err) {
    if (isForeignKeyViolation(err)) {
      throw new ApiError(
        409,
        "This user still has linked records that could not be removed automatically. Try deactivating the account instead."
      );
    }
    throw err;
  }

  await deleteSubscriberByEmail(target.email).catch(() => {});
}

async function updateTeamUserCapabilities({ userId, capabilities }) {
  const updated = await updateUserCapabilitiesById({
    id: userId,
    can_post_events: capabilities.can_post_events,
    can_create_influencer_profile: capabilities.can_create_influencer_profile,
    can_post_deals: capabilities.can_post_deals,
    can_sell_platform_tickets: capabilities.can_sell_platform_tickets
  });
  if (!updated) {
    throw new ApiError(404, "User not found");
  }
}

async function listNewsletterSubscribers(query = {}) {
  const { page, limit, offset } = getPagination(query);
  const { rows, total } = await listSubscribersPaginated({ offset, limit });
  return { rows, total, page, limit };
}

async function getNewsletterSubscribersExportRows() {
  return getAllSubscribersForExport();
}

async function removeNewsletterSubscriberById(subscriberId) {
  const deleted = await deleteSubscriberById(subscriberId);
  if (!deleted) {
    throw new ApiError(404, "Subscriber not found");
  }
}

async function listContactMessages(query = {}) {
  const { page, limit, offset } = getPagination(query);
  const { rows, total } = await listMessagesPaginated({ offset, limit });
  return { rows, total, page, limit };
}

async function getContactMessagesExportRows() {
  return getAllMessagesForExport();
}

function splitNameFallback(fullName = "") {
  const parts = String(fullName).trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts.slice(0, -1).join(" ") || parts[0] || "",
    lastName: parts.length > 1 ? parts[parts.length - 1] : ""
  };
}

async function syncNewsletterSubscribersToMailchimp() {
  const rows = await getAllSubscribersForExport();
  let synced = 0;
  let skipped = 0;
  let failed = 0;
  let skippedNoEmail = 0;
  const failures = [];

  if (!isMailchimpConfigured()) {
    return {
      total: rows.length,
      synced: 0,
      skipped: rows.length,
      skippedNoEmail: 0,
      skippedMailchimpNotConfigured: rows.length,
      failed: 0,
      failures: [],
      hint:
        "Mailchimp env vars are missing or empty on this server. In Render, set MAILCHIMP_API_KEY, MAILCHIMP_LIST_ID, and MAILCHIMP_SERVER_PREFIX (e.g. us5 — only the datacenter prefix, not the full URL). Redeploy after saving."
    };
  }

  for (const row of rows) {
    const email = String(row.email || "").trim().toLowerCase();
    if (!email) {
      skipped += 1;
      skippedNoEmail += 1;
      continue;
    }

    let firstName = String(row.first_name || "").trim();
    let lastName = String(row.last_name || "").trim();
    if (!firstName && !lastName) {
      const split = splitNameFallback(String(row.user_name || ""));
      firstName = split.firstName;
      lastName = split.lastName;
    }
    const cityName = String(row.city_name || "").trim();
    const phoneNumber = String(row.mobile_number || "").trim();

    const result = await syncMailchimpSubscriber({
      email,
      firstName,
      lastName,
      cityName,
      phoneNumber
    });

    if (result?.synced) {
      synced += 1;
    } else if (result?.skipped) {
      skipped += 1;
    } else {
      failed += 1;
      failures.push({
        email,
        error: result?.error || "Unknown Mailchimp error"
      });
    }
  }

  const hint =
    skippedNoEmail > 0 && skippedNoEmail === skipped
      ? "All rows were skipped because subscriber email was empty (unexpected with user-linked export)."
      : undefined;

  return {
    total: rows.length,
    synced,
    skipped,
    skippedNoEmail,
    failed,
    failures: failures.slice(0, 20),
    ...(hint ? { hint } : {})
  };
}

async function getAdminNotifications({ adminId, limit = 25 }) {
  await purgeReadNotificationsOlderThan({ adminId, minutes: 5 });
  const [rows, unread] = await Promise.all([
    listAdminNotifications({ adminId, limit }),
    countUnreadAdminNotifications({ adminId })
  ]);
  const [[pendingEvents]] = await pool.query(
    "SELECT COUNT(*) AS total FROM events WHERE status = 'pending'"
  );
  const [[pendingDeals]] = await pool.query(
    "SELECT COUNT(*) AS total FROM deals WHERE status = 'pending'"
  );
  const [[pendingInfluencers]] = await pool.query(
    "SELECT COUNT(*) AS total FROM influencers WHERE status = 'pending'"
  );
  const [[pendingDealers]] = await pool.query(
    "SELECT COUNT(*) AS total FROM dealer_profiles WHERE status = 'pending'"
  );
  const [[newContacts]] = await pool.query(
    "SELECT COUNT(*) AS total FROM contact_messages WHERE status = 'new'"
  );

  const summary = [];
  if (Number(pendingEvents.total || 0) > 0) {
    summary.push({
      id: "summary-pending-events",
      type: "summary",
      entity_type: "events",
      entity_id: null,
      title: "Pending event approvals",
      message: `${pendingEvents.total} event submissions waiting for review`,
      is_read: 0,
      created_at: new Date().toISOString()
    });
  }
  if (Number(pendingDeals.total || 0) > 0) {
    summary.push({
      id: "summary-pending-deals",
      type: "summary",
      entity_type: "deals",
      entity_id: null,
      title: "Pending deal approvals",
      message: `${pendingDeals.total} deal submissions waiting for review`,
      is_read: 0,
      created_at: new Date().toISOString()
    });
  }
  if (Number(pendingInfluencers.total || 0) > 0) {
    summary.push({
      id: "summary-pending-influencers",
      type: "summary",
      entity_type: "influencers",
      entity_id: null,
      title: "Pending influencer approvals",
      message: `${pendingInfluencers.total} influencer profiles waiting for review`,
      is_read: 0,
      created_at: new Date().toISOString()
    });
  }
  if (Number(pendingDealers.total || 0) > 0) {
    summary.push({
      id: "summary-pending-dealers",
      type: "summary",
      entity_type: "dealers",
      entity_id: null,
      title: "Pending dealer approvals",
      message: `${pendingDealers.total} dealer profiles waiting for review`,
      is_read: 0,
      created_at: new Date().toISOString()
    });
  }
  if (Number(newContacts.total || 0) > 0) {
    summary.push({
      id: "summary-new-contacts",
      type: "summary",
      entity_type: "contact",
      entity_id: null,
      title: "New contact messages",
      message: `${newContacts.total} new contact requests need attention`,
      is_read: 0,
      created_at: new Date().toISOString()
    });
  }

  return { rows: [...summary, ...rows], unread: Number(unread || 0) };
}

async function markAdminNotificationsRead({ adminId }) {
  await markAllAdminNotificationsRead({ adminId });
  const unread = await countUnreadAdminNotifications({ adminId });
  return { unread: Number(unread || 0) };
}

async function deleteAdminNotification({ adminId, notificationId }) {
  const deleted = await deleteAdminNotificationById({ adminId, notificationId });
  if (!deleted) {
    throw new ApiError(404, "Notification not found");
  }
  const unread = await countUnreadAdminNotifications({ adminId });
  return { unread: Number(unread || 0) };
}

async function updateEventListingVisibility({ eventId, isListed }) {
  const { updateEventListed } = require("../models/eventModel");
  const updated = await updateEventListed({ eventId, isListed: Boolean(isListed) });
  if (!updated) {
    throw new ApiError(404, "Event not found");
  }
  return true;
}

async function updateEventAcceptBookingsFlag({ eventId, acceptBookings }) {
  const { updateEventAcceptBookings, findEventById } = require("../models/eventModel");
  const existing = await findEventById(eventId);
  if (!existing) {
    throw new ApiError(404, "Event not found");
  }
  const updated = await updateEventAcceptBookings({
    eventId,
    acceptBookings: Boolean(acceptBookings)
  });
  if (!updated) {
    throw new ApiError(404, "Event not found");
  }
  return true;
}

async function updateEventHomeFeaturedVisibility({ eventId, homeFeatured }) {
  const { updateEventHomeFeatured, findEventById } = require("../models/eventModel");
  const existing = await findEventById(eventId);
  if (!existing) {
    throw new ApiError(404, "Event not found");
  }
  const updated = await updateEventHomeFeatured({ eventId, homeFeatured: Boolean(homeFeatured) });
  if (!updated) {
    throw new ApiError(404, "Event not found");
  }
  return true;
}

module.exports = {
  getModerationQueue,
  getAnalytics,
  listListings,
  getListingById,
  updateListingStatus,
  editListing,
  deleteListing,
  updateEventListingVisibility,
  updateEventAcceptBookingsFlag,
  updateEventHomeFeaturedVisibility,
  createStaffUser,
  fetchTeamUsers,
  fetchAllUsers,
  updateTeamUserCapabilities,
  deactivateAccount,
  activateAccount,
  removeUserAccount,
  listNewsletterSubscribers,
  getNewsletterSubscribersExportRows,
  removeNewsletterSubscriberById,
  listContactMessages,
  getContactMessagesExportRows,
  syncNewsletterSubscribersToMailchimp,
  getAdminNotifications,
  markAdminNotificationsRead,
  deleteAdminNotification
};
