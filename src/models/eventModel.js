const { pool } = require("../config/db");
const { resolveListingIdFromParam } = require("../utils/listingSlug");
const { setPublicSlug } = require("./listingSlugModel");
const { normalizeDateList } = require("../utils/eventSchedule");
const { normalizeTicketSalesMode, readTicketSalesModeRaw } = require("../utils/eventTicketSalesMode");
const { normalizeSeatingMode } = require("../utils/seatingMode");
const { parseTotalSeats } = require("../utils/eventSeats");
const {
  parseTicketLevelsFromEvent,
  normalizeTicketLevelsInput,
  resolveEventListPrice,
  normalizeTicketTiersSort
} = require("../utils/eventTicketLevels");
const { parsePromoVideoUrls, promoVideoUrlsDbValue } = require("../utils/youtubeVideo");
const { sqlAssignFragment, toJsonDbString } = require("../utils/jsonDb");
const { listCitiesByIds } = require("./cityModel");
const { parsePreSaleCityIds, CITY_FILTER_SQL } = require("../utils/eventPreSale");

const UPCOMING_EVENT_SQL = `(
  (e.schedule_type = 'range' AND e.event_end_date >= CURDATE())
  OR (e.schedule_type = 'multiple' AND e.event_date >= CURDATE())
  OR ((e.schedule_type = 'single' OR e.schedule_type IS NULL) AND e.event_date >= CURDATE())
  OR (IFNULL(e.pre_sale, 0) = 1 AND e.event_date IS NULL)
)`;

const PUBLIC_LISTED_SQL = `e.is_listed = 1 AND e.show_on_events_page = 1`;

/** Public card/list projection — omits description, seating keys, and organizer internals. */
const EVENT_CARD_SELECT_SQL = `e.id,
       e.public_slug,
       e.title,
       e.image_url,
       e.gallery_image_urls,
       e.event_date,
       e.event_time,
       e.duration_minutes,
       e.schedule_type,
       e.event_start_date,
       e.event_end_date,
       e.event_dates_json,
       e.price,
       e.ticket_levels_json,
       e.ticket_sales_mode,
       e.seating_mode,
       e.city_id,
       e.category_id,
       e.venue,
       e.venue_name,
       e.status,
       e.is_listed,
       e.show_on_events_page,
       e.accept_bookings,
       e.sold_out,
       e.pre_sale,
       e.pre_sale_city_ids,
       e.home_featured,
       e.home_featured_at,
       e.is_yay_deal_event,
       e.one_of_a_kind_manual,
       e.deal_event_discount_code,
       e.popularity_score,
       e.ga_page_views_7d,
       e.ga_page_views_30d,
       e.click_count,
       e.view_count,
       e.created_at,
       e.updated_at,
       c.name AS city_name,
       c.state AS city_state,
       cat.name AS category_name`;

const EVENT_FEATURED_SELECT_SQL = `${EVENT_CARD_SELECT_SQL},
       e.description`;

async function attachDiscoveryCounts(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    return rows;
  }
  const ids = rows.map((row) => Number(row.id)).filter((id) => Number.isFinite(id) && id > 0);
  if (!ids.length) {
    return rows.map((row) => ({ ...row, booking_count: 0, category_event_count: 0 }));
  }

  const bookingMap = new Map();
  try {
    const [bookingRows] = await pool.query(
      `SELECT event_id, COUNT(*) AS booking_count
       FROM event_bookings
       WHERE event_id IN (?) AND payment_status IN ('paid', 'free')
       GROUP BY event_id`,
      [ids]
    );
    for (const row of bookingRows || []) {
      bookingMap.set(Number(row.event_id), Number(row.booking_count) || 0);
    }
  } catch (err) {
    if (err?.code !== "ER_BAD_FIELD_ERROR") {
      throw err;
    }
    const [bookingRows] = await pool.query(
      `SELECT event_id, COUNT(*) AS booking_count
       FROM event_bookings
       WHERE event_id IN (?)
       GROUP BY event_id`,
      [ids]
    );
    for (const row of bookingRows || []) {
      bookingMap.set(Number(row.event_id), Number(row.booking_count) || 0);
    }
  }

  const cityIds = [...new Set(rows.map((row) => Number(row.city_id)).filter((id) => id > 0))];
  const categoryIds = [...new Set(rows.map((row) => Number(row.category_id)).filter((id) => id > 0))];
  const categoryMap = new Map();
  if (cityIds.length && categoryIds.length) {
    const [catRows] = await pool.query(
      `SELECT city_id, category_id, COUNT(*) AS category_event_count
       FROM events
       WHERE status = 'approved'
         AND is_listed = 1
         AND show_on_events_page = 1
         AND city_id IN (?)
         AND category_id IN (?)
       GROUP BY city_id, category_id`,
      [cityIds, categoryIds]
    );
    for (const row of catRows || []) {
      categoryMap.set(`${Number(row.city_id)}:${Number(row.category_id)}`, Number(row.category_event_count) || 0);
    }
  }

  return rows.map((row) => ({
    ...row,
    booking_count: bookingMap.get(Number(row.id)) || 0,
    category_event_count:
      categoryMap.get(`${Number(row.city_id) || 0}:${Number(row.category_id) || 0}`) || 0
  }));
}

async function attachPreSaleCities(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    return rows;
  }
  const ids = [
    ...new Set(
      rows.flatMap((row) => {
        const parsed = parsePreSaleCityIds(row.pre_sale_city_ids);
        if (parsed.length) {
          return parsed;
        }
        const fallback = Number(row.city_id);
        return Number.isFinite(fallback) && fallback > 0 ? [fallback] : [];
      })
    )
  ];
  const cities = ids.length ? await listCitiesByIds(ids) : [];
  const byId = new Map(cities.map((city) => [Number(city.id), city]));
  return rows.map((row) => {
    const cityIds = parsePreSaleCityIds(row.pre_sale_city_ids);
    const resolvedIds = cityIds.length
      ? cityIds
      : Number(row.city_id) > 0
        ? [Number(row.city_id)]
        : [];
    return {
      ...row,
      pre_sale_city_ids: cityIds,
      pre_sale_cities: resolvedIds
        .map((id) => byId.get(id))
        .filter(Boolean)
        .map((city) => ({
          id: Number(city.id),
          name: String(city.name || "City"),
          state: city.state ? String(city.state) : "",
          label: city.state ? `${city.name}, ${city.state}` : String(city.name || "City")
        }))
    };
  });
}

async function mapDiscoveryRows(rows) {
  const withCounts = await attachDiscoveryCounts((rows || []).map(normalizeEventRow));
  return attachPreSaleCities(withCounts);
}

function parseHighlights(value) {
  if (!value) {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_err) {
    return String(value)
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
}

function parseGalleryImageUrls(value) {
  if (!value) {
    return [];
  }
  if (Buffer.isBuffer(value)) {
    return parseGalleryImageUrls(value.toString("utf8"));
  }
  if (Array.isArray(value)) {
    return value.map((u) => String(u || "").trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed)
        ? parsed.map((u) => String(u || "").trim()).filter(Boolean)
        : [];
    } catch (_err) {
      return [];
    }
  }
  if (typeof value === "object") {
    return parseGalleryImageUrls(Object.values(value));
  }
  return [];
}

function galleryImageUrlsDbValue(value) {
  const urls = parseGalleryImageUrls(value);
  return urls.length ? toJsonDbString(urls) : null;
}

function toBoolFlag(raw, defaultValue = false) {
  if (raw === undefined || raw === null) {
    return defaultValue;
  }
  if (typeof raw === "boolean") {
    return raw;
  }
  return Number(raw) !== 0 && String(raw) !== "0" && String(raw).toLowerCase() !== "false";
}

function normalizeFeeType(raw) {
  return String(raw || "percent").toLowerCase() === "fixed" ? "fixed" : "percent";
}

function normalizePlatformFeeType(raw) {
  const type = String(raw || "percent").toLowerCase();
  if (type === "fixed") {
    return "fixed";
  }
  if (type === "fixed_per_seat") {
    return "fixed_per_seat";
  }
  return "percent";
}

function normalizeCheckoutConfigFromPayload(payload = {}) {
  const serviceEnabled = toBoolFlag(payload.service_fee_enabled, false);
  const platformEnabled = toBoolFlag(payload.platform_fee_enabled, false);
  const vendorEnabled = toBoolFlag(payload.vendor_code_enabled, false);
  const vendorLinkWaiveFees =
    vendorEnabled && toBoolFlag(payload.vendor_link_waive_fees, false);
  const vendorLinkFlatDiscount = vendorEnabled
    ? Math.max(0, Number(payload.vendor_link_flat_discount) || 0)
    : 0;
  const rawDiscountType = String(payload.vendor_link_flat_discount_type || "per_booking").toLowerCase();
  const vendorLinkFlatDiscountType = !vendorEnabled
    ? "per_booking"
    : rawDiscountType === "per_seat"
      ? "per_seat"
      : rawDiscountType === "percent"
        ? "percent"
        : "per_booking";
  const sponsorEnabled = toBoolFlag(payload.sponsor_inquiry_enabled, false);
  const influencerPartnerEnabled = toBoolFlag(payload.influencer_partner_enabled, false);
  const sponsorTicketsEnabled = toBoolFlag(payload.sponsor_tickets_enabled, false);
  const sponsorEmail = sponsorEnabled
    ? String(payload.sponsor_contact_email || "").trim().toLowerCase() || null
    : null;
  const sponsorPhone = sponsorEnabled
    ? String(payload.sponsor_contact_phone || "").trim() || null
    : null;
  const influencerEmail = influencerPartnerEnabled
    ? String(payload.influencer_partner_contact_email || "").trim().toLowerCase() || null
    : null;
  const influencerPhone = influencerPartnerEnabled
    ? String(payload.influencer_partner_contact_phone || "").trim() || null
    : null;
  return {
    service_fee_enabled: serviceEnabled ? 1 : 0,
    service_fee_type: normalizeFeeType(payload.service_fee_type),
    service_fee_value: Math.max(0, Number(payload.service_fee_value) || 0),
    platform_fee_enabled: platformEnabled ? 1 : 0,
    platform_fee_type: normalizePlatformFeeType(payload.platform_fee_type),
    platform_fee_value: Math.max(0, Number(payload.platform_fee_value) || 0),
    vendor_code_enabled: vendorEnabled ? 1 : 0,
    // Tracking code is share-generated; legacy vendor_discount_* stay unused.
    vendor_code: null,
    vendor_discount_type: "percent",
    vendor_discount_value: 0,
    vendor_link_waive_fees: vendorLinkWaiveFees ? 1 : 0,
    vendor_link_flat_discount: vendorLinkFlatDiscount,
    vendor_link_flat_discount_type: vendorLinkFlatDiscountType,
    coupon_codes_enabled: toBoolFlag(payload.coupon_codes_enabled, true) ? 1 : 0,
    sponsor_inquiry_enabled: sponsorEnabled ? 1 : 0,
    influencer_partner_enabled: influencerPartnerEnabled ? 1 : 0,
    sponsor_contact_email: sponsorEmail,
    sponsor_contact_phone: sponsorPhone,
    influencer_partner_contact_email: influencerEmail,
    influencer_partner_contact_phone: influencerPhone,
    sponsor_tickets_enabled: sponsorTicketsEnabled ? 1 : 0,
    show_on_events_page: toBoolFlag(payload.show_on_events_page, true) ? 1 : 0,
    accept_bookings: toBoolFlag(payload.accept_bookings, true) ? 1 : 0,
    sold_out: toBoolFlag(payload.sold_out, false) ? 1 : 0,
    pre_sale: toBoolFlag(payload.pre_sale, false) ? 1 : 0,
    pre_sale_city_ids: (() => {
      const ids = parsePreSaleCityIds(payload.pre_sale_city_ids);
      return ids.length ? JSON.stringify(ids) : null;
    })(),
    // Mirrors show_on_events_page so new events stay consistent with admin Active.
    is_listed: toBoolFlag(
      Object.prototype.hasOwnProperty.call(payload, "is_listed")
        ? payload.is_listed
        : payload.show_on_events_page,
      true
    )
      ? 1
      : 0
  };
}

function normalizeEventRow(row) {
  if (!row) {
    return row;
  }
  const isListedRaw = row.is_listed;
  const is_listed =
    isListedRaw === undefined || isListedRaw === null ? true : Number(isListedRaw) !== 0;
  const ticket_levels = parseTicketLevelsFromEvent(row);
  const ticket_sales_mode = normalizeTicketSalesMode(readTicketSalesModeRaw(row));
  const seating_mode = normalizeSeatingMode(row.seating_mode);
  const listPrice = resolveEventListPrice({
    ...row,
    ticket_sales_mode,
    ticket_levels
  });

  return {
    ...row,
    is_listed,
    ticket_sales_mode,
    seating_mode,
    ticket_levels,
    ticket_tiers_sort: normalizeTicketTiersSort(row.ticket_tiers_sort),
    price: listPrice != null ? listPrice : row.price,
    service_fee_enabled: toBoolFlag(row.service_fee_enabled, false),
    service_fee_type: normalizeFeeType(row.service_fee_type),
    service_fee_value: Number(row.service_fee_value) || 0,
    platform_fee_enabled: toBoolFlag(row.platform_fee_enabled, false),
    platform_fee_type: normalizePlatformFeeType(row.platform_fee_type),
    platform_fee_value: Number(row.platform_fee_value) || 0,
    vendor_code_enabled: toBoolFlag(row.vendor_code_enabled, false),
    vendor_code: row.vendor_code ? String(row.vendor_code) : null,
    vendor_discount_type:
      String(row.vendor_discount_type || "percent").toLowerCase() === "fixed_amount"
        ? "fixed_amount"
        : "percent",
    vendor_discount_value: Number(row.vendor_discount_value) || 0,
    vendor_link_waive_fees: toBoolFlag(row.vendor_link_waive_fees, false),
    vendor_link_flat_discount: Math.max(0, Number(row.vendor_link_flat_discount) || 0),
    vendor_link_flat_discount_type: (() => {
      const t = String(row.vendor_link_flat_discount_type || "per_booking").toLowerCase();
      if (t === "per_seat") return "per_seat";
      if (t === "percent") return "percent";
      return "per_booking";
    })(),
    coupon_codes_enabled: toBoolFlag(row.coupon_codes_enabled, true),
    sponsor_inquiry_enabled: toBoolFlag(row.sponsor_inquiry_enabled, false),
    influencer_partner_enabled: toBoolFlag(row.influencer_partner_enabled, false),
    sponsor_contact_email: row.sponsor_contact_email ? String(row.sponsor_contact_email).trim() : null,
    sponsor_contact_phone: row.sponsor_contact_phone ? String(row.sponsor_contact_phone).trim() : null,
    influencer_partner_contact_email: row.influencer_partner_contact_email
      ? String(row.influencer_partner_contact_email).trim()
      : null,
    influencer_partner_contact_phone: row.influencer_partner_contact_phone
      ? String(row.influencer_partner_contact_phone).trim()
      : null,
    sponsor_tickets_enabled: toBoolFlag(row.sponsor_tickets_enabled, false),
    show_on_events_page: toBoolFlag(row.show_on_events_page, true),
    accept_bookings: toBoolFlag(row.accept_bookings, true),
    sold_out: toBoolFlag(row.sold_out, false),
    pre_sale: toBoolFlag(row.pre_sale, false),
    pre_sale_city_ids: parsePreSaleCityIds(row.pre_sale_city_ids),
    home_featured: toBoolFlag(row.home_featured, false),
    event_highlights: parseHighlights(row.event_highlights),
    gallery_image_urls: parseGalleryImageUrls(row.gallery_image_urls),
    promo_video_urls: parsePromoVideoUrls(row.promo_video_urls),
    event_dates: normalizeDateList(
      (() => {
        if (!row.event_dates_json) {
          return [];
        }
        try {
          const parsed = JSON.parse(row.event_dates_json);
          return Array.isArray(parsed) ? parsed : [];
        } catch (_err) {
          return String(row.event_dates_json)
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean);
        }
      })()
    )
  };
}

async function countApprovedEventsByOrganizer(organizerId) {
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS cnt FROM events WHERE organizer_id = ? AND status = 'approved'`,
    [organizerId]
  );
  return Number(rows[0]?.cnt) || 0;
}

async function createEvent(payload) {
  const {
    title,
    description,
    event_date,
    schedule_type,
    event_start_date,
    event_end_date,
    event_dates,
    event_time,
    venue,
    venue_name,
    venue_address,
    google_maps_link,
    city_id,
    category_id,
    organizer_id,
    ticket_link,
    ticket_sales_mode,
    seating_mode,
    total_seats,
    image_url,
    gallery_image_urls,
    promo_video_urls,
    price,
    duration_hours,
    duration_minutes,
    age_limit,
    languages,
    genres,
    event_highlights,
    price_per_day,
    is_yay_deal_event,
    deal_event_discount_code,
    ticket_levels,
    ticket_levels_json,
    status: requestedStatus
  } = payload;
  const initialStatus = requestedStatus === "approved" ? "approved" : "pending";

  const highlightsValue = Array.isArray(event_highlights)
    ? JSON.stringify(event_highlights)
    : event_highlights || null;
  const normalizedEventDates = normalizeDateList(event_dates || []);
  const eventDatesValue = normalizedEventDates.length ? JSON.stringify(normalizedEventDates) : null;
  const scheduleType = schedule_type || "single";
  const perDayPrice = price_per_day !== undefined ? price_per_day : price;
  const yayDeal =
    is_yay_deal_event === true || is_yay_deal_event === 1 || String(is_yay_deal_event || "") === "1";
  const discountCode =
    yayDeal && deal_event_discount_code != null && String(deal_event_discount_code).trim()
      ? String(deal_event_discount_code).trim()
      : null;

  const galleryForDb = galleryImageUrlsDbValue(gallery_image_urls);
  const promoForDb = promoVideoUrlsDbValue(promo_video_urls);

  const ticketSalesMode = normalizeTicketSalesMode(ticket_sales_mode ?? payload.ticketSalesMode);
  const seatingMode =
    ticketSalesMode === "platform"
      ? normalizeSeatingMode(seating_mode ?? payload.seatingMode)
      : "general";
  const seatsTotal =
    ticketSalesMode === "platform" && seatingMode !== "reserved"
      ? parseTotalSeats(total_seats ?? payload.totalSeats)
      : null;
  const levelsNormalized = normalizeTicketLevelsInput(ticket_levels ?? ticket_levels_json);
  const levelsJson = levelsNormalized.length ? JSON.stringify(levelsNormalized) : null;
  const ticketTiersSort = normalizeTicketTiersSort(
    payload.ticket_tiers_sort ?? payload.ticketTiersSort
  );
  const listPrice =
    levelsNormalized.length > 0
      ? Math.min(...levelsNormalized.map((l) => l.price))
      : perDayPrice || 0;

  const checkoutConfig = normalizeCheckoutConfigFromPayload(payload);

  const [result] = await pool.query(
    `INSERT INTO events
      (title, description, event_date, schedule_type, event_start_date, event_end_date, event_dates_json, event_time, venue, city_id, category_id,
       venue_name, venue_address, google_maps_link, organizer_id, ticket_link, ticket_sales_mode, seating_mode, total_seats,
       image_url, gallery_image_urls, promo_video_urls, price, ticket_levels_json, ticket_tiers_sort, duration_hours, duration_minutes, age_limit, languages, genres, event_highlights,
       is_yay_deal_event, deal_event_discount_code,
       service_fee_enabled, service_fee_type, service_fee_value,
       platform_fee_enabled, platform_fee_type, platform_fee_value,
       vendor_code_enabled, vendor_code, vendor_discount_type, vendor_discount_value,
       vendor_link_waive_fees, vendor_link_flat_discount, vendor_link_flat_discount_type,
       coupon_codes_enabled, sponsor_inquiry_enabled, influencer_partner_enabled,
       sponsor_contact_email, sponsor_contact_phone,
       influencer_partner_contact_email, influencer_partner_contact_phone,
       sponsor_tickets_enabled,
       show_on_events_page, accept_bookings, sold_out, pre_sale, pre_sale_city_ids, is_listed,
       status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS JSON), CAST(? AS JSON), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS JSON), ?, ?, NOW(), NOW())`,
    [
      title,
      description || null,
      event_date || null,
      scheduleType,
      event_start_date || null,
      event_end_date || null,
      eventDatesValue,
      event_time || null,
      String(venue || venue_name || "").trim(),
      city_id,
      category_id,
      venue_name || venue,
      venue_address || null,
      google_maps_link || null,
      organizer_id,
      ticket_link || null,
      ticketSalesMode,
      seatingMode,
      seatsTotal,
      image_url || null,
      galleryForDb,
      promoForDb,
      listPrice,
      levelsJson,
      ticketTiersSort,
      duration_hours ?? null,
      duration_minutes ?? null,
      age_limit || null,
      languages || null,
      genres || null,
      highlightsValue,
      yayDeal ? 1 : 0,
      yayDeal ? discountCode : null,
      checkoutConfig.service_fee_enabled,
      checkoutConfig.service_fee_type,
      checkoutConfig.service_fee_value,
      checkoutConfig.platform_fee_enabled,
      checkoutConfig.platform_fee_type,
      checkoutConfig.platform_fee_value,
      checkoutConfig.vendor_code_enabled,
      checkoutConfig.vendor_code,
      checkoutConfig.vendor_discount_type,
      checkoutConfig.vendor_discount_value,
      checkoutConfig.vendor_link_waive_fees,
      checkoutConfig.vendor_link_flat_discount,
      checkoutConfig.vendor_link_flat_discount_type,
      checkoutConfig.coupon_codes_enabled,
      checkoutConfig.sponsor_inquiry_enabled,
      checkoutConfig.influencer_partner_enabled,
      checkoutConfig.sponsor_contact_email,
      checkoutConfig.sponsor_contact_phone,
      checkoutConfig.influencer_partner_contact_email,
      checkoutConfig.influencer_partner_contact_phone,
      checkoutConfig.sponsor_tickets_enabled,
      checkoutConfig.show_on_events_page,
      checkoutConfig.accept_bookings,
      checkoutConfig.sold_out,
      checkoutConfig.pre_sale,
      checkoutConfig.pre_sale_city_ids,
      checkoutConfig.is_listed,
      initialStatus
    ]
  );

  const insertId = result.insertId;
  try {
    await pool.query(`UPDATE events SET ticket_sales_mode = ?, seating_mode = ? WHERE id = ?`, [
      ticketSalesMode,
      seatingMode,
      insertId
    ]);
  } catch (_err) {
    try {
      await pool.query(`UPDATE events SET ticket_sales_mode = ? WHERE id = ?`, [ticketSalesMode, insertId]);
    } catch (_err2) {
      /* ignore if column missing on legacy DB */
    }
  }

  try {
    await setPublicSlug("events", insertId, title);
  } catch (_err) {
    /* public_slug column may be missing before migration */
  }

  return insertId;
}

async function updateEventStatus({ eventId, status, adminId, reviewNote }) {
  const [result] = await pool.query(
    `UPDATE events
     SET status = ?, reviewed_by = ?, reviewed_at = NOW(), review_note = ?, updated_at = NOW()
     WHERE id = ?`,
    [status, adminId, reviewNote || null, eventId]
  );
  return result.affectedRows > 0;
}

async function findEventById(id) {
  const [rows] = await pool.query("SELECT * FROM events WHERE id = ? LIMIT 1", [id]);
  return normalizeEventRow(rows[0] || null);
}

const EVENT_DETAIL_SELECT_SQL = `SELECT
           e.*,
           c.name AS city_name,
           cat.name AS category_name,
           u.name AS organizer_name
         FROM events e
         LEFT JOIN cities c ON c.id = e.city_id
         LEFT JOIN categories cat ON cat.id = e.category_id
         LEFT JOIN users u ON u.id = e.organizer_id`;

async function queryEventDetail({ id, slug, publicOnly }) {
  const where = [];
  const params = [];
  if (id) {
    where.push("e.id = ?");
    params.push(id);
  } else if (slug) {
    where.push("e.public_slug = ?");
    params.push(slug);
  } else {
    return null;
  }
  if (publicOnly) {
    // Direct links work for any approved event. Listings still use PUBLIC_LISTED_SQL.
    where.push("e.status = 'approved'");
  }
  const [rows] = await pool.query(
    `${EVENT_DETAIL_SELECT_SQL} WHERE ${where.join(" AND ")} LIMIT 1`,
    params
  );
  const [event] = await attachPreSaleCities(
    await attachDiscoveryCounts((rows || []).map(normalizeEventRow))
  );
  return event || null;
}

function canPreviewPrivateEvent(event, viewerUser) {
  if (!event) {
    return false;
  }
  const viewerId = Number(viewerUser?.id ?? viewerUser?.userId ?? viewerUser?.sub);
  if (!Number.isFinite(viewerId) || viewerId <= 0) {
    return false;
  }
  if (String(viewerUser.role || "").toLowerCase() === "admin") {
    return true;
  }
  return Number(event.organizer_id) === viewerId;
}

function isEventPubliclyVisible(event) {
  if (!event) {
    return false;
  }
  const approved = String(event.status || "").toLowerCase() === "approved";
  const listed =
    event.is_listed !== false &&
    event.is_listed !== 0 &&
    String(event.is_listed) !== "false";
  const shown =
    event.show_on_events_page !== false &&
    event.show_on_events_page !== 0 &&
    String(event.show_on_events_page) !== "false";
  return approved && listed && shown;
}

async function findPublicEventBySlugOrId(param) {
  const { id, slug } = resolveListingIdFromParam(param);
  if (id) {
    const byId = await findPublicEventById(id);
    if (byId) {
      return byId;
    }
  }
  if (slug) {
    try {
      return await queryEventDetail({ slug, publicOnly: true });
    } catch (_err) {
      return null;
    }
  }
  return null;
}

async function findPublicEventById(id) {
  return queryEventDetail({ id, publicOnly: true });
}

async function findEventBySlugOrIdAnyStatus(param) {
  const { id, slug } = resolveListingIdFromParam(param);
  let row = null;
  if (id) {
    row = await queryEventDetail({ id, publicOnly: false });
  }
  if (!row && slug) {
    try {
      row = await queryEventDetail({ slug, publicOnly: false });
    } catch (_err) {
      row = null;
    }
  }
  return row || null;
}

async function findEventDetailBySlugOrIdForViewer(param, viewerUser) {
  const publicEvent = await findPublicEventBySlugOrId(param);
  if (publicEvent) {
    return { event: publicEvent, viewerPreview: false };
  }
  const viewerId = Number(viewerUser?.id ?? viewerUser?.userId ?? viewerUser?.sub);
  if (!Number.isFinite(viewerId) || viewerId <= 0) {
    return null;
  }
  const row = await findEventBySlugOrIdAnyStatus(param);
  if (!row || !canPreviewPrivateEvent(row, viewerUser)) {
    return null;
  }
  return { event: row, viewerPreview: !isEventPubliclyVisible(row) };
}

async function enableCouponCodesForOrganizerEvents(eventIds, organizerId) {
  const ids = [...new Set((Array.isArray(eventIds) ? eventIds : []).map(Number).filter((id) => id > 0))];
  if (!ids.length) {
    return 0;
  }
  const placeholders = ids.map(() => "?").join(", ");
  const [result] = await pool.query(
    `UPDATE events
     SET coupon_codes_enabled = 1, updated_at = NOW()
     WHERE organizer_id = ?
       AND ticket_sales_mode = 'platform'
       AND id IN (${placeholders})`,
    [organizerId, ...ids]
  );
  return result.affectedRows || 0;
}

async function enableCouponCodesForAllPlatformEvents(organizerId) {
  const [result] = await pool.query(
    `UPDATE events
     SET coupon_codes_enabled = 1, updated_at = NOW()
     WHERE organizer_id = ?
       AND ticket_sales_mode = 'platform'`,
    [organizerId]
  );
  return result.affectedRows || 0;
}

async function updateEventListed({ eventId, isListed }) {
  const flag = isListed ? 1 : 0;
  // Keep show_on_events_page in sync so organizer + admin inactive hide the same way.
  const [result] = await pool.query(
    `UPDATE events SET is_listed = ?, show_on_events_page = ?, updated_at = NOW() WHERE id = ?`,
    [flag, flag, eventId]
  );
  return result.affectedRows > 0;
}

async function updateEventAcceptBookings({ eventId, acceptBookings }) {
  const flag = acceptBookings ? 1 : 0;
  const [result] = await pool.query(
    `UPDATE events SET accept_bookings = ?, updated_at = NOW() WHERE id = ?`,
    [flag, eventId]
  );
  return result.affectedRows > 0;
}

async function updateEventHomeFeatured({ eventId, homeFeatured }) {
  const flag = homeFeatured ? 1 : 0;
  const [result] = await pool.query(
    `UPDATE events
     SET home_featured = ?,
         home_featured_at = IF(? = 1, NOW(), NULL),
         updated_at = NOW()
     WHERE id = ?`,
    [flag, flag, eventId]
  );
  return result.affectedRows > 0;
}

async function listEventsByOrganizer(organizerId) {
  const [rows] = await pool.query(
    `SELECT e.*, c.name AS city_name, cat.name AS category_name
     FROM events e
     LEFT JOIN cities c ON c.id = e.city_id
     LEFT JOIN categories cat ON cat.id = e.category_id
     WHERE e.organizer_id = ?
     ORDER BY e.created_at DESC`,
    [organizerId]
  );
  return attachPreSaleCities(rows.map(normalizeEventRow));
}

async function updateEventByOrganizer({ eventId, organizerId, updates }) {
  const allowed = [
    "title",
    "description",
    "event_date",
    "schedule_type",
    "event_start_date",
    "event_end_date",
    "event_dates",
    "event_time",
    "venue",
    "venue_name",
    "venue_address",
    "google_maps_link",
    "city_id",
    "category_id",
    "ticket_link",
    "ticket_sales_mode",
    "total_seats",
    "image_url",
    "gallery_image_urls",
    "promo_video_urls",
    "price",
    "price_per_day",
    "duration_hours",
    "duration_minutes",
    "age_limit",
    "languages",
    "genres",
    "event_highlights",
    "is_yay_deal_event",
    "deal_event_discount_code",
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
    "sponsor_inquiry_enabled",
    "influencer_partner_enabled",
    "sponsor_contact_email",
    "sponsor_contact_phone",
    "influencer_partner_contact_email",
    "influencer_partner_contact_phone",
    "sponsor_tickets_enabled",
    "show_on_events_page",
    "accept_bookings",
    "sold_out",
    "pre_sale",
    "pre_sale_city_ids",
    "is_listed",
    "ticket_levels",
    "ticket_levels_json",
    "ticket_tiers_sort",
    "seating_mode"
  ];

  const entries = Object.entries(updates)
    .filter(([key, value]) => allowed.includes(key) && value !== undefined)
    .map(([key, value]) => {
      if (key === "event_highlights" && Array.isArray(value)) {
        return [key, JSON.stringify(value)];
      }
      if (key === "event_dates" && Array.isArray(value)) {
        return ["event_dates_json", JSON.stringify(normalizeDateList(value))];
      }
      if (key === "pre_sale_city_ids") {
        const ids = parsePreSaleCityIds(value);
        return [key, ids.length ? JSON.stringify(ids) : null];
      }
      if (key === "event_date" || key === "event_start_date" || key === "event_end_date" || key === "event_time") {
        if (value == null || value === "") {
          return [key, null];
        }
        return [key, value];
      }
      if (key === "venue" || key === "venue_name" || key === "venue_address") {
        const text = String(value || "").trim();
        return [key, key === "venue_address" ? text || null : text];
      }
      if (key === "google_maps_link") {
        const text = String(value || "").trim();
        return [key, text || null];
      }
      if (key === "price_per_day") {
        return ["price", value];
      }
      if (key === "is_yay_deal_event") {
        const on = value === true || value === 1 || String(value) === "1";
        return [key, on ? 1 : 0];
      }
      if (key === "deal_event_discount_code") {
        if (value == null || value === "") {
          return [key, null];
        }
        return [key, String(value).trim()];
      }
      if (key === "gallery_image_urls") {
        return [key, galleryImageUrlsDbValue(value)];
      }
      if (key === "promo_video_urls") {
        return [key, promoVideoUrlsDbValue(value)];
      }
      if (key === "ticket_sales_mode") {
        return [key, normalizeTicketSalesMode(value)];
      }
      if (key === "total_seats") {
        const mode = updates.ticket_sales_mode
          ? normalizeTicketSalesMode(updates.ticket_sales_mode)
          : null;
        const parsed = parseTotalSeats(value);
        if (mode === "external") {
          return [key, null];
        }
        return [key, parsed];
      }
      if (key === "ticket_levels" || key === "ticket_levels_json") {
        const levels = normalizeTicketLevelsInput(value);
        const json = levels.length ? JSON.stringify(levels) : null;
        return ["ticket_levels_json", json];
      }
      if (key === "ticket_tiers_sort") {
        return [key, normalizeTicketTiersSort(value)];
      }
      if (key === "seating_mode") {
        return [key, normalizeSeatingMode(value)];
      }
      if (
        key === "service_fee_enabled" ||
        key === "platform_fee_enabled" ||
        key === "vendor_code_enabled" ||
        key === "vendor_link_waive_fees" ||
        key === "coupon_codes_enabled" ||
        key === "sponsor_inquiry_enabled" ||
        key === "influencer_partner_enabled" ||
        key === "sponsor_tickets_enabled" ||
        key === "show_on_events_page" ||
        key === "accept_bookings" ||
        key === "sold_out" ||
        key === "pre_sale" ||
        key === "is_listed"
      ) {
        const defaultOn =
          key === "coupon_codes_enabled" ||
          key === "show_on_events_page" ||
          key === "accept_bookings" ||
          key === "is_listed";
        return [key, toBoolFlag(value, defaultOn) ? 1 : 0];
      }
      if (key === "sponsor_contact_email" || key === "influencer_partner_contact_email") {
        if (value == null || value === "") {
          return [key, null];
        }
        return [key, String(value).trim().toLowerCase()];
      }
      if (key === "sponsor_contact_phone" || key === "influencer_partner_contact_phone") {
        if (value == null || value === "") {
          return [key, null];
        }
        return [key, String(value).trim()];
      }
      if (key === "service_fee_type") {
        return [key, normalizeFeeType(value)];
      }
      if (key === "platform_fee_type") {
        return [key, normalizePlatformFeeType(value)];
      }
      if (key === "service_fee_value" || key === "platform_fee_value") {
        return [key, Math.max(0, Number(value) || 0)];
      }
      if (key === "vendor_code") {
        if (value == null || value === "") {
          return [key, null];
        }
        return [key, String(value).trim().slice(0, 40)];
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
      return [key, value];
    });

  // Clear vendor tracking + link perks when the flag is toggled off / rewritten.
  if (Object.prototype.hasOwnProperty.call(updates, "vendor_code_enabled")) {
    if (!Object.prototype.hasOwnProperty.call(updates, "vendor_code")) {
      entries.push(["vendor_code", null]);
    }
    if (!Object.prototype.hasOwnProperty.call(updates, "vendor_discount_value")) {
      entries.push(["vendor_discount_value", 0]);
    }
    if (!Object.prototype.hasOwnProperty.call(updates, "vendor_discount_type")) {
      entries.push(["vendor_discount_type", "percent"]);
    }
    if (!toBoolFlag(updates.vendor_code_enabled, false)) {
      if (!Object.prototype.hasOwnProperty.call(updates, "vendor_link_waive_fees")) {
        entries.push(["vendor_link_waive_fees", 0]);
      }
      if (!Object.prototype.hasOwnProperty.call(updates, "vendor_link_flat_discount")) {
        entries.push(["vendor_link_flat_discount", 0]);
      }
      if (!Object.prototype.hasOwnProperty.call(updates, "vendor_link_flat_discount_type")) {
        entries.push(["vendor_link_flat_discount_type", "per_booking"]);
      }
    }
  }

  if (Object.prototype.hasOwnProperty.call(updates, "sponsor_inquiry_enabled")) {
    const sponsorOn = toBoolFlag(updates.sponsor_inquiry_enabled, false);
    if (!sponsorOn) {
      if (!Object.prototype.hasOwnProperty.call(updates, "sponsor_contact_email")) {
        entries.push(["sponsor_contact_email", null]);
      }
      if (!Object.prototype.hasOwnProperty.call(updates, "sponsor_contact_phone")) {
        entries.push(["sponsor_contact_phone", null]);
      }
    }
  }
  if (Object.prototype.hasOwnProperty.call(updates, "influencer_partner_enabled")) {
    const influencerOn = toBoolFlag(updates.influencer_partner_enabled, false);
    if (!influencerOn) {
      if (!Object.prototype.hasOwnProperty.call(updates, "influencer_partner_contact_email")) {
        entries.push(["influencer_partner_contact_email", null]);
      }
      if (!Object.prototype.hasOwnProperty.call(updates, "influencer_partner_contact_phone")) {
        entries.push(["influencer_partner_contact_phone", null]);
      }
    }
  }

  // Keep organizer visibility in sync with admin Active (is_listed) so hero/public hide globally.
  if (
    Object.prototype.hasOwnProperty.call(updates, "show_on_events_page") &&
    !Object.prototype.hasOwnProperty.call(updates, "is_listed")
  ) {
    entries.push([
      "is_listed",
      toBoolFlag(updates.show_on_events_page, true) ? 1 : 0
    ]);
  }
  if (
    Object.prototype.hasOwnProperty.call(updates, "is_listed") &&
    !Object.prototype.hasOwnProperty.call(updates, "show_on_events_page")
  ) {
    entries.push([
      "show_on_events_page",
      toBoolFlag(updates.is_listed, true) ? 1 : 0
    ]);
  }

  if (!entries.length) {
    return false;
  }

  const setClause = entries.map(([key]) => sqlAssignFragment(key)).join(", ");
  const values = entries.map(([, value]) => value);
  const [result] = await pool.query(
    `UPDATE events
     SET ${setClause}, updated_at = NOW()
     WHERE id = ? AND organizer_id = ?`,
    [...values, eventId, organizerId]
  );
  // Keep public_slug stable after create so shared links do not drift when the title changes.
  return result.affectedRows > 0;
}

async function publishOrganizerEvent({ eventId, organizerId }) {
  const [result] = await pool.query(
    `UPDATE events
     SET status = 'approved', review_note = NULL, updated_at = NOW()
     WHERE id = ? AND organizer_id = ?`,
    [eventId, organizerId]
  );
  return result.affectedRows > 0;
}

async function deleteEventByOrganizer({ eventId, organizerId }) {
  const [result] = await pool.query(
    `DELETE FROM events
     WHERE id = ? AND organizer_id = ?`,
    [eventId, organizerId]
  );
  return result.affectedRows > 0;
}

async function listEvents({ filters, pagination }) {
  const conditions = [];
  const whereValues = [];
  const selectValues = [];

  // Default: hide expired events unless caller provided explicit date/month filters.
  if (filters.futureOnly) {
    conditions.push(UPCOMING_EVENT_SQL);
  }

  if (filters.status) {
    conditions.push("e.status = ?");
    whereValues.push(filters.status);
  }
  if (filters.publicListedOnly) {
    conditions.push("e.is_listed = 1");
    conditions.push("e.show_on_events_page = 1");
  }
  if (filters.cityId) {
    conditions.push(CITY_FILTER_SQL);
    whereValues.push(filters.cityId, JSON.stringify(Number(filters.cityId)));
  }
  if (filters.categoryId) {
    conditions.push("e.category_id = ?");
    whereValues.push(filters.categoryId);
  }
  if (filters.q) {
    conditions.push("(e.title LIKE ? OR e.description LIKE ?)");
    whereValues.push(`%${filters.q}%`, `%${filters.q}%`);
  }
  if (filters.date) {
    conditions.push(
      `(
        (e.schedule_type = 'range' AND e.event_start_date <= ? AND e.event_end_date >= ?)
        OR (e.schedule_type = 'multiple' AND JSON_CONTAINS(COALESCE(e.event_dates_json, '[]'), JSON_QUOTE(?)))
        OR ((e.schedule_type = 'single' OR e.schedule_type IS NULL) AND e.event_date = ?)
      )`
    );
    whereValues.push(filters.date, filters.date, filters.date, filters.date);
  }
  if (filters.time) {
    conditions.push("COALESCE(e.event_time, '00:00:00') >= ?");
    whereValues.push(filters.time.length === 5 ? `${filters.time}:00` : filters.time);
  }
  if (filters.monthStart && filters.monthEnd) {
    conditions.push("e.event_date >= ? AND e.event_date < ?");
    whereValues.push(filters.monthStart, filters.monthEnd);
  }
  if (filters.priceMin !== null) {
    conditions.push("e.price >= ?");
    whereValues.push(filters.priceMin);
  }
  if (filters.priceMax !== null) {
    conditions.push("e.price <= ?");
    whereValues.push(filters.priceMax);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  const sortOrder = filters.sortOrder === "asc" ? "ASC" : "DESC";
  let orderBy = "e.created_at DESC";

  if (filters.sortBy === "price") {
    orderBy = `e.price ${sortOrder}`;
  } else if (filters.sortBy === "popularity") {
    orderBy = `e.ga_page_views_30d ${sortOrder}, e.popularity_score ${sortOrder}`;
  } else if (filters.sortBy === "newest") {
    orderBy = "e.created_at DESC";
  } else if (filters.sortBy === "event_date") {
    orderBy = `e.event_date ${sortOrder}, e.id ASC`;
  } else if (filters.sortBy === "relevance" && filters.q) {
    orderBy = "relevance_score DESC, e.popularity_score DESC";
  }
  if (filters.sortBy !== "price") {
    orderBy = `e.home_featured DESC, e.home_featured_at DESC, ${orderBy}`;
  }

  let relevanceSelect = "0 AS relevance_score";
  if (filters.q) {
    relevanceSelect = `
      ((CASE WHEN e.title LIKE ? THEN 3 ELSE 0 END) +
       (CASE WHEN e.description LIKE ? THEN 2 ELSE 0 END)) AS relevance_score
    `;
    selectValues.push(`%${filters.q}%`, `%${filters.q}%`);
  }

  const [countRows] = await pool.query(
    `SELECT COUNT(*) AS total
     FROM events e
     ${whereClause}`,
    whereValues
  );

  const [rows] = await pool.query(
    `SELECT
       ${EVENT_CARD_SELECT_SQL},
       ${relevanceSelect}
     FROM events e
     LEFT JOIN cities c ON c.id = e.city_id
     LEFT JOIN categories cat ON cat.id = e.category_id
     ${whereClause}
     ORDER BY ${orderBy}
     LIMIT ? OFFSET ?`,
    [...selectValues, ...whereValues, pagination.limit, pagination.offset]
  );

  return { total: countRows[0].total, rows: await mapDiscoveryRows(rows) };
}

async function listFeaturedEvents({ cityId, limit = 6 }) {
  const values = [];
  const cityClause = cityId ? `AND ${CITY_FILTER_SQL}` : "";
  if (cityId) {
    values.push(cityId, JSON.stringify(Number(cityId)));
  }
  values.push(limit);

  const [rows] = await pool.query(
    `SELECT
       ${EVENT_FEATURED_SELECT_SQL}
     FROM events e
     LEFT JOIN cities c ON c.id = e.city_id
     LEFT JOIN categories cat ON cat.id = e.category_id
     WHERE e.status = 'approved'
       AND ${PUBLIC_LISTED_SQL}
       AND ${UPCOMING_EVENT_SQL}
       ${cityClause}
     ORDER BY e.home_featured DESC, e.home_featured_at DESC, e.event_date ASC, e.id ASC
     LIMIT ?`,
    values
  );

  return mapDiscoveryRows(rows);
}

async function listSpotlightEvents({ categoryId, q, date, limit = 24 } = {}) {
  const values = [];
  const conditions = [
    "e.status = 'approved'",
    PUBLIC_LISTED_SQL,
    "e.home_featured = 1",
    UPCOMING_EVENT_SQL
  ];
  if (categoryId) {
    conditions.push("e.category_id = ?");
    values.push(categoryId);
  }
  if (q) {
    conditions.push("(e.title LIKE ? OR e.description LIKE ?)");
    values.push(`%${q}%`, `%${q}%`);
  }
  if (date) {
    conditions.push(
      `(
        (e.schedule_type = 'range' AND e.event_start_date <= ? AND e.event_end_date >= ?)
        OR (e.schedule_type = 'multiple' AND JSON_CONTAINS(COALESCE(e.event_dates_json, '[]'), JSON_QUOTE(?)))
        OR ((e.schedule_type = 'single' OR e.schedule_type IS NULL) AND e.event_date = ?)
      )`
    );
    values.push(date, date, date, date);
  }
  values.push(Math.max(1, Number(limit) || 24));

  const [rows] = await pool.query(
    `SELECT
       ${EVENT_FEATURED_SELECT_SQL}
     FROM events e
     LEFT JOIN cities c ON c.id = e.city_id
     LEFT JOIN categories cat ON cat.id = e.category_id
     WHERE ${conditions.join(" AND ")}
     ORDER BY e.home_featured_at DESC, e.event_date ASC, e.id ASC
     LIMIT ?`,
    values
  );

  return mapDiscoveryRows(rows);
}

async function incrementEventPopularity({ eventId, delta, clickDelta = 0, viewDelta = 0 }) {
  const safeDelta = Number(delta) || 0;
  const safeClick = Number(clickDelta) || 0;
  const safeView = Number(viewDelta) || 0;
  const [result] = await pool.query(
    `UPDATE events
     SET click_count = click_count + ?,
         view_count = view_count + ?,
         popularity_score = popularity_score + CASE WHEN status = 'approved' THEN ? ELSE 0 END,
         updated_at = NOW()
     WHERE id = ?`,
    [safeClick, safeView, safeDelta, eventId]
  );
  if (result.affectedRows <= 0) {
    return { updated: false, click_count: 0, view_count: 0 };
  }
  const [rows] = await pool.query(
    "SELECT COALESCE(click_count, 0) AS click_count, COALESCE(view_count, 0) AS view_count FROM events WHERE id = ? LIMIT 1",
    [eventId]
  );
  return {
    updated: true,
    click_count: Number(rows[0]?.click_count) || 0,
    view_count: Number(rows[0]?.view_count) || 0
  };
}

async function getEventClickCount(eventId) {
  const [rows] = await pool.query(
    "SELECT COALESCE(click_count, 0) AS click_count FROM events WHERE id = ? LIMIT 1",
    [eventId]
  );
  return Number(rows[0]?.click_count) || 0;
}

module.exports = {
  createEvent,
  countApprovedEventsByOrganizer,
  normalizeEventRow,
  updateEventStatus,
  findEventById,
  findPublicEventById,
  findPublicEventBySlugOrId,
  findEventBySlugOrIdAnyStatus,
  findEventDetailBySlugOrIdForViewer,
  updateEventListed,
  updateEventAcceptBookings,
  updateEventHomeFeatured,
  enableCouponCodesForOrganizerEvents,
  enableCouponCodesForAllPlatformEvents,
  listEvents,
  listEventsByOrganizer,
  updateEventByOrganizer,
  publishOrganizerEvent,
  deleteEventByOrganizer,
  listFeaturedEvents,
  listSpotlightEvents,
  incrementEventPopularity,
  getEventClickCount
};
