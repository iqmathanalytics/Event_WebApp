const { z } = require("zod");

const joinPresaleSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(190),
    city_id: z.coerce.number().int().positive(),
    ticket_level_id: z.string().trim().min(1).max(80).optional(),
    tickets_needed: z.coerce
      .number()
      .int()
      .min(1, "Choose how many tickets you need.")
      .max(10, "Choose between 1 and 10 tickets.")
      .optional()
      .default(1)
  }),
  query: z.object({}).passthrough(),
  params: z.object({
    eventId: z.string().regex(/^\d+$/)
  })
});

const listPresaleSchema = z.object({
  body: z.object({}).passthrough(),
  query: z.object({}).passthrough(),
  params: z.object({
    eventId: z.string().regex(/^\d+$/)
  })
});

module.exports = {
  joinPresaleSchema,
  listPresaleSchema
};
