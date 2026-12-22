const { z } = require("zod");

const eventIdParamsSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({}).passthrough(),
  params: z.object({
    eventId: z.string().regex(/^\d+$/)
  })
});

const vendorCodeField = z
  .preprocess((v) => {
    const code = String(v ?? "")
      .trim()
      .toUpperCase();
    return code || undefined;
  }, z.string().min(3).max(40).regex(/^[A-Za-z0-9]+$/).optional())
  .optional();

const createVendorShareSchema = z.object({
  body: z
    .object({
      email: z.string().trim().email().max(190).optional(),
      name: z.string().trim().min(1).max(120).optional(),
      invite_kind: z.enum(["account", "link_only"]).optional(),
      vendor_code: vendorCodeField
    })
    .superRefine((data, ctx) => {
      const kind =
        data.invite_kind === "link_only" || (data.name && !data.email) ? "link_only" : "account";
      if (kind === "link_only") {
        if (!String(data.name || "").trim()) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Enter a partner name.",
            path: ["name"]
          });
        }
        return;
      }
      if (!data.email) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Enter a partner email.",
          path: ["email"]
        });
      }
    }),
  query: z.object({}).passthrough(),
  params: z.object({
    eventId: z.string().regex(/^\d+$/)
  })
});

const revokeVendorShareSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({}).passthrough(),
  params: z.object({
    eventId: z.string().regex(/^\d+$/),
    shareId: z.string().regex(/^\d+$/)
  })
});

const linkDiscountTypeEnum = z.enum([
  "flat_per_booking",
  "flat_per_seat",
  "percent_per_booking",
  "percent_per_seat",
  // legacy aliases accepted then normalized server-side
  "per_booking",
  "per_seat",
  "percent"
]);

const updateVendorSharePerksSchema = z.object({
  body: z
    .object({
      link_discount_value: z.coerce.number().min(0).max(100000),
      link_discount_type: linkDiscountTypeEnum
    })
    .superRefine((data, ctx) => {
      const type = String(data.link_discount_type || "").toLowerCase();
      const isPercent = type === "percent" || type.startsWith("percent_");
      if (isPercent && Number(data.link_discount_value) > 100) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["link_discount_value"],
          message: "Percent discount cannot exceed 100"
        });
      }
    }),
  query: z.object({}).passthrough(),
  params: z.object({
    eventId: z.string().regex(/^\d+$/),
    shareId: z.string().regex(/^\d+$/)
  })
});

const publicVendorLinkPerksSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({
    vendor: z.string().trim().min(3).max(40).optional(),
    vendor_code: z.string().trim().min(3).max(40).optional()
  }),
  params: z.object({
    eventId: z.string().regex(/^\d+$/)
  })
});

const acceptVendorInviteSchema = z.object({
  body: z.object({
    token: z.string().trim().min(10).max(80)
  }),
  query: z.object({}).passthrough(),
  params: z.object({}).passthrough()
});

const vendorInsightsSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({
    share_id: z.string().regex(/^\d+$/).optional(),
    vendor_code: z.string().trim().max(40).optional(),
    hourly_date: z.string().trim().max(32).optional()
  }),
  params: z.object({
    eventId: z.string().regex(/^\d+$/)
  })
});

const vendorHitSchema = z.object({
  body: z.object({
    vendor_code: z.string().trim().min(3).max(40),
    session_key: z.string().trim().min(8).max(64),
    path: z.string().trim().max(255).optional(),
    heartbeat: z.boolean().optional()
  }),
  query: z.object({}).passthrough(),
  params: z.object({
    eventId: z.string().regex(/^\d+$/)
  })
});

module.exports = {
  eventIdParamsSchema,
  createVendorShareSchema,
  revokeVendorShareSchema,
  updateVendorSharePerksSchema,
  publicVendorLinkPerksSchema,
  acceptVendorInviteSchema,
  vendorInsightsSchema,
  vendorHitSchema
};
