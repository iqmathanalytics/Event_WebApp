const { z } = require("zod");

const eventIdParamsSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({}).passthrough(),
  params: z.object({
    eventId: z.string().regex(/^\d+$/)
  })
});

const createCheckInLinkSchema = z.object({
  body: z.object({
    label: z.string().trim().max(120).optional()
  }),
  query: z.object({}).passthrough(),
  params: z.object({
    eventId: z.string().regex(/^\d+$/)
  })
});

const checkInLinkIdParamsSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({}).passthrough(),
  params: z.object({
    eventId: z.string().regex(/^\d+$/),
    linkId: z.string().regex(/^\d+$/)
  })
});

const publicCheckInLinkTokenSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({}).passthrough(),
  params: z.object({
    token: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{64}$/, "Invalid check-in link")
  })
});

module.exports = {
  eventIdParamsSchema,
  createCheckInLinkSchema,
  checkInLinkIdParamsSchema,
  publicCheckInLinkTokenSchema
};
