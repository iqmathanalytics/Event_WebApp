const { z } = require("zod");

const ageLimitEnum = z.enum(["All Ages", "5 yrs +", "12 yrs +", "18 yrs +"]);
const scheduleTypeEnum = z.enum(["single", "multiple", "range"]);

const highlightsSchema = z
  .union([z.array(z.string().min(1).max(80)).max(20), z.string().max(4000)])
  .optional();
const dateArraySchema = z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(366).optional();
const galleryImageUrlsSchema = z.array(z.string().url().max(1000)).max(12).optional();
const promoVideoUrlsSchema = z.array(z.string().max(1000)).max(6).optional();
const ticketSalesModeEnum = z.enum(["external", "platform"]);
const { coerceTicketSalesModeBodyInput } = require("../utils/eventTicketSalesMode");

const ticketLevelSchema = z.object({
  id: z.string().min(1).max(80).optional(),
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional().default(""),
  price: z.coerce.number().min(0),
  sort_order: z.coerce.number().int().min(0).max(99).optional(),
  seats: z.coerce.number().int().min(1).max(50000).optional().nullable(),
  valid_upto: z
    .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(""), z.null()])
    .optional(),
  color_key: z.preprocess(
    (v) => (v == null ? undefined : String(v).trim().toLowerCase()),
    z.string().max(32).optional()
  ),
  color: z.preprocess(
    (v) => (v == null ? undefined : String(v).trim()),
    z.string().max(16).optional()
  )
});

const ticketLevelsField = z
  .union([z.array(ticketLevelSchema).max(12), z.string().max(50000)])
  .optional();

const boolish = z.preprocess((v) => {
  if (v === undefined || v === null || v === "") {
    return undefined;
  }
  if (typeof v === "boolean") {
    return v;
  }
  if (v === 1 || v === "1" || v === "true" || v === true) {
    return true;
  }
  if (v === 0 || v === "0" || v === "false" || v === false) {
    return false;
  }
  return v;
}, z.boolean().optional());

const feeTypeEnum = z.enum(["percent", "fixed"]);
const platformFeeTypeEnum = z.enum(["percent", "fixed", "fixed_per_seat"]);

const checkoutConfigFields = {
  service_fee_enabled: boolish,
  service_fee_type: feeTypeEnum.optional(),
  service_fee_value: z.coerce.number().min(0).max(100000).optional(),
  platform_fee_enabled: boolish,
  platform_fee_type: platformFeeTypeEnum.optional(),
  platform_fee_value: z.coerce.number().min(0).max(100000).optional(),
  vendor_code_enabled: boolish,
  vendor_code: z.string().max(40).optional(),
  vendor_discount_type: z.enum(["percent", "fixed_amount"]).optional(),
  vendor_discount_value: z.coerce.number().min(0).max(100000).optional(),
  vendor_link_waive_fees: boolish,
  vendor_link_flat_discount: z.coerce.number().min(0).max(100000).optional(),
  vendor_link_flat_discount_type: z.enum(["per_booking", "per_seat", "percent"]).optional(),
  coupon_codes_enabled: boolish,
  sponsor_inquiry_enabled: boolish,
  influencer_partner_enabled: boolish,
  sponsor_tickets_enabled: boolish,
  sponsor_contact_email: z.preprocess(
    (v) => (v === null || v === "" ? undefined : v),
    z.string().trim().email().max(190).optional()
  ),
  sponsor_contact_phone: z.preprocess(
    (v) => (v === null || v === "" ? undefined : String(v).trim()),
    z.string().min(7).max(40).optional()
  ),
  influencer_partner_contact_email: z.preprocess(
    (v) => (v === null || v === "" ? undefined : v),
    z.string().trim().email().max(190).optional()
  ),
  influencer_partner_contact_phone: z.preprocess(
    (v) => (v === null || v === "" ? undefined : String(v).trim()),
    z.string().min(7).max(40).optional()
  ),
  show_on_events_page: boolish,
  accept_bookings: boolish,
  sold_out: boolish,
  pre_sale: boolish,
  pre_sale_city_ids: z.preprocess((v) => {
    if (v == null || v === "") {
      return undefined;
    }
    if (Array.isArray(v)) {
      return v;
    }
    if (typeof v === "string") {
      try {
        const parsed = JSON.parse(v);
        return Array.isArray(parsed) ? parsed : undefined;
      } catch (_err) {
        return undefined;
      }
    }
    return undefined;
  }, z.array(z.coerce.number().int().positive()).max(64).optional()),
  is_listed: boolish
};

function refineCheckoutConfigFields(data, ctx) {
  // Service fee is a fixed platform rate when enabled — no custom percent/amount to validate.
  if (data.platform_fee_enabled === true) {
    const type = data.platform_fee_type || "percent";
    const value = Number(data.platform_fee_value ?? 0);
    if (type === "percent" && value > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["platform_fee_value"],
        message: "Platform fee percent cannot exceed 100"
      });
    }
  }
  // Vendor link perks only apply when partner-link tracking is enabled.
  if (data.vendor_code_enabled === false) {
    // Ignore perk values when tracking is off (model also clears them).
  } else if (data.vendor_link_flat_discount != null) {
    const flat = Number(data.vendor_link_flat_discount);
    if (!Number.isFinite(flat) || flat < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["vendor_link_flat_discount"],
        message: "Partner-link discount must be a non-negative amount"
      });
    }
    const dtype = String(data.vendor_link_flat_discount_type || "per_booking").toLowerCase();
    if (dtype === "percent" && flat > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["vendor_link_flat_discount"],
        message: "Partner-link percent discount cannot exceed 100"
      });
    }
  }
  if (data.sponsor_inquiry_enabled === true) {
    const email = String(data.sponsor_contact_email || "").trim();
    const phone = String(data.sponsor_contact_phone || "").trim();
    if (!email) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sponsor_contact_email"],
        message: "Sponsor contact email is required when sponsor inquiries are enabled"
      });
    }
    if (!phone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sponsor_contact_phone"],
        message: "Sponsor contact phone is required when sponsor inquiries are enabled"
      });
    }
  }
  if (data.influencer_partner_enabled === true) {
    const email = String(data.influencer_partner_contact_email || "").trim();
    const phone = String(data.influencer_partner_contact_phone || "").trim();
    if (!email) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["influencer_partner_contact_email"],
        message: "Influencer partner contact email is required when influencer partner is enabled"
      });
    }
    if (!phone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["influencer_partner_contact_phone"],
        message: "Influencer partner contact phone is required when influencer partner is enabled"
      });
    }
  }
}

/** JSON often sends `null`; coerce so older Zod / strict string schemas still accept it. */
function optionalTicketLinkUrl(maxLen) {
  return z.preprocess(
    (v) => (v === null || v === "" ? undefined : v),
    z.string().url().max(maxLen).optional()
  );
}

const submitEventBodySchema = z
  .object({
    title: z.string().min(3).max(220),
    description: z.string().max(20000).optional(),
    event_date: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(""), z.null()]).optional(),
    schedule_type: scheduleTypeEnum.optional(),
    event_start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    event_end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    event_dates: dateArraySchema,
    event_time: z.union([z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/), z.literal(""), z.null()]).optional(),
    venue: z.string().max(255).optional().default(""),
    venue_name: z.string().max(255).optional(),
    venue_address: z.string().max(500).optional(),
    google_maps_link: z.union([z.string().url().max(1000), z.literal(""), z.null()]).optional(),
    city_id: z.number().int().positive(),
    category_id: z.number().int().positive(),
    /** Required on create unless the event is pre-sale, so we never infer "external" from a stale ticket_link when mode was omitted. */
    ticket_sales_mode: z.preprocess(coerceTicketSalesModeBodyInput, ticketSalesModeEnum.optional()),
    total_seats: z.coerce.number().int().min(1).max(50000).optional(),
    seating_mode: z.enum(["general", "reserved"]).optional(),
    seatsio_chart_key: z.preprocess(
      (v) => (v == null || v === "" ? undefined : String(v).trim()),
      z.string().min(1).max(120).optional()
    ),
    ticket_link: optionalTicketLinkUrl(1000),
    image_url: z.string().url().optional(),
    gallery_image_urls: galleryImageUrlsSchema,
    promo_video_urls: promoVideoUrlsSchema,
    price: z.number().min(0).optional(),
    price_per_day: z.number().min(0).optional(),
    duration_hours: z.number().int().min(0).max(168).optional(),
    duration_minutes: z.number().int().min(0).max(59).optional(),
    age_limit: ageLimitEnum.optional(),
    languages: z.string().max(255).optional(),
    genres: z.string().max(255).optional(),
    event_highlights: highlightsSchema,
    is_yay_deal_event: z.boolean().optional(),
    deal_event_discount_code: z.string().max(80).optional(),
    ticket_levels: ticketLevelsField,
    ticket_levels_json: ticketLevelsField,
    ticket_tiers_sort: z.enum(["price_asc", "price_desc"]).optional(),
    ...checkoutConfigFields
  })
  .superRefine((data, ctx) => {
    refineCheckoutConfigFields(data, ctx);
    const preSale = data.pre_sale === true;
    const soldOut = data.sold_out === true;
    if (preSale && soldOut) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["pre_sale"],
        message: "Choose either pre-sale or sold out, not both"
      });
    }
    if (preSale) {
      const cities = Array.isArray(data.pre_sale_city_ids) ? data.pre_sale_city_ids : [];
      if (!cities.length && !data.city_id) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pre_sale_city_ids"],
          message: "Select at least one city for pre-sale"
        });
      }
    } else {
      const venue = String(data.venue || data.venue_name || "").trim();
      if (venue.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["venue"],
          message: "Venue name is required"
        });
      }
      const scheduleType = data.schedule_type || "single";
      if (scheduleType === "multiple") {
        if (!Array.isArray(data.event_dates) || data.event_dates.length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["event_dates"],
            message: "At least one event date is required for multiple-date events"
          });
        }
      } else if (scheduleType === "range") {
        if (!data.event_start_date || !data.event_end_date) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["event_start_date"],
            message: "Start and end dates are required for range events"
          });
        }
      } else if (!data.event_date) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["event_date"],
          message: "Event date is required"
        });
      }
    }

    const ticketMode = data.ticket_sales_mode;
    if (!preSale && !ticketMode) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ticket_sales_mode"],
        message: "Ticket sales mode is required"
      });
    }
    if (ticketMode === "external" && !preSale) {
      const link = data.ticket_link != null ? String(data.ticket_link).trim() : "";
      if (!link) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["ticket_link"],
          message: "Ticket link is required for external ticketing"
        });
      }
    }
    if (ticketMode === "platform" && !preSale) {
      const reserved = String(data.seating_mode || "general").toLowerCase() === "reserved";
      if (!reserved) {
        const seats = Number(data.total_seats);
        if (!Number.isFinite(seats) || seats < 1) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["total_seats"],
            message: "Total seats is required for on-site ticket booking (at least 1)"
          });
        }
      } else if (!String(data.seatsio_chart_key || "").trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["seatsio_chart_key"],
          message: "Design and confirm a seating chart before saving a seated event"
        });
      }
    }
  });

const submitEventSchema = z.object({
  body: submitEventBodySchema,
  query: z.object({}).passthrough(),
  params: z.object({}).passthrough()
});

const moderateEventSchema = z.object({
  body: z.object({
    note: z.string().max(500).optional()
  }),
  query: z.object({}).passthrough(),
  params: z.object({
    id: z.string().regex(/^\d+$/)
  })
});

const fetchEventsSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({
    status: z.enum(["pending", "approved", "rejected"]).optional(),
    city: z.string().regex(/^\d+$/).optional(),
    category: z.string().regex(/^\d+$/).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional(),
    month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    price_min: z.string().regex(/^\d+(\.\d+)?$/).optional(),
    price_max: z.string().regex(/^\d+(\.\d+)?$/).optional(),
    q: z.string().max(120).optional(),
    search: z.string().max(120).optional(),
    sort: z.enum(["price", "newest", "relevance", "popularity", "event_date"]).optional(),
    sort_order: z.enum(["asc", "desc"]).optional(),
    page: z.string().regex(/^\d+$/).optional(),
    limit: z.string().regex(/^\d+$/).optional()
  }),
  params: z.object({}).passthrough()
});

const { publicListingParamSchema } = require("./listingParam");

const fetchEventByIdSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({}).passthrough(),
  params: z.object({
    id: publicListingParamSchema
  })
});

const fetchFeaturedEventsSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({
    city: z.string().regex(/^\d+$/).optional(),
    limit: z.string().regex(/^\d+$/).optional()
  }),
  params: z.object({}).passthrough()
});

const trackEventAnalyticsSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({}).passthrough(),
  params: z.object({
    id: publicListingParamSchema
  })
});

const trackEventPresenceSchema = z.object({
  body: z.object({
    session_key: z.string().trim().min(8).max(64)
  }),
  query: z.object({}).passthrough(),
  params: z.object({
    id: publicListingParamSchema
  })
});

const editOwnEventBodySchema = z
  .object({
    title: z.string().min(3).max(220).optional(),
    description: z.string().max(20000).optional(),
    event_date: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(""), z.null()]).optional(),
    schedule_type: scheduleTypeEnum.optional(),
    event_start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    event_end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    event_dates: dateArraySchema,
    event_time: z.union([z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/), z.literal(""), z.null()]).optional(),
    venue: z.string().max(255).optional(),
    venue_name: z.string().max(255).optional(),
    venue_address: z.string().max(500).optional(),
    google_maps_link: z.union([z.string().url().max(1000), z.literal(""), z.null()]).optional(),
    city_id: z.coerce.number().int().positive().optional(),
    category_id: z.coerce.number().int().positive().optional(),
    ticket_sales_mode: z.preprocess(coerceTicketSalesModeBodyInput, ticketSalesModeEnum.optional()),
    total_seats: z.coerce.number().int().min(1).max(50000).optional(),
    seating_mode: z.enum(["general", "reserved"]).optional(),
    seatsio_chart_key: z.preprocess(
      (v) => (v == null || v === "" ? undefined : String(v).trim()),
      z.string().min(1).max(120).optional()
    ),
    ticket_link: optionalTicketLinkUrl(1000),
    image_url: z.string().url().optional(),
    gallery_image_urls: galleryImageUrlsSchema,
    promo_video_urls: promoVideoUrlsSchema,
    price: z.coerce.number().min(0).optional(),
    price_per_day: z.coerce.number().min(0).optional(),
    duration_hours: z.coerce.number().int().min(0).max(168).optional(),
    duration_minutes: z.coerce.number().int().min(0).max(59).optional(),
    age_limit: ageLimitEnum.optional(),
    languages: z.string().max(255).optional(),
    genres: z.string().max(255).optional(),
    event_highlights: highlightsSchema,
    is_yay_deal_event: z.boolean().optional(),
    deal_event_discount_code: z.string().max(80).optional(),
    ticket_levels: ticketLevelsField,
    ticket_levels_json: ticketLevelsField,
    ticket_tiers_sort: z.enum(["price_asc", "price_desc"]).optional(),
    ...checkoutConfigFields
  })
  .superRefine((data, ctx) => {
    refineCheckoutConfigFields(data, ctx);
    if (data.is_yay_deal_event === true) {
      const code = String(data.deal_event_discount_code || "").trim();
      if (!code) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["deal_event_discount_code"],
          message: "Discount code is required for exclusive deal events"
        });
      }
    }

    if (data.pre_sale === true && data.sold_out === true) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["pre_sale"],
        message: "Choose either pre-sale or sold out, not both"
      });
    }

    if (data.pre_sale === true) {
      return;
    }

    if (!data.schedule_type) {
      return;
    }
    if (data.schedule_type === "multiple" && (!Array.isArray(data.event_dates) || data.event_dates.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["event_dates"],
        message: "At least one event date is required for multiple-date events"
      });
    }
    if (
      data.schedule_type === "range" &&
      (!data.event_start_date || !data.event_end_date)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["event_start_date"],
        message: "Start and end dates are required for range events"
      });
    }

    if (data.ticket_sales_mode === "external" && data.pre_sale !== true) {
      const link = data.ticket_link != null ? String(data.ticket_link).trim() : "";
      if (!link) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["ticket_link"],
          message: "Ticket link is required for external ticketing"
        });
      }
    }
    if (data.ticket_sales_mode === "platform" && data.pre_sale !== true) {
      const seats = Number(data.total_seats);
      if (data.total_seats !== undefined && (!Number.isFinite(seats) || seats < 1)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["total_seats"],
          message: "Total seats must be at least 1 for on-site ticket booking"
        });
      }
    }
  });

const editOwnEventSchema = z.object({
  body: editOwnEventBodySchema,
  query: z.object({}).passthrough(),
  params: z.object({
    id: z.string().regex(/^\d+$/)
  })
});

const deleteOwnEventSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({}).passthrough(),
  params: z.object({
    id: z.string().regex(/^\d+$/)
  })
});

module.exports = {
  submitEventSchema,
  moderateEventSchema,
  fetchEventsSchema,
  fetchEventByIdSchema,
  fetchFeaturedEventsSchema,
  editOwnEventSchema,
  deleteOwnEventSchema,
  trackEventAnalyticsSchema,
  trackEventPresenceSchema,
  ticketLevelSchema
};
