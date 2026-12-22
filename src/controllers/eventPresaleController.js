const asyncHandler = require("../utils/asyncHandler");
const eventPresaleService = require("../services/eventPresaleService");

const joinEventPresale = asyncHandler(async (req, res) => {
  const data = await eventPresaleService.joinEventPresale(
    Number(req.params.eventId),
    req.validated.body
  );
  res.status(201).json({
    success: true,
    message: data.email_sent
      ? "You're on the pre-sale list. Check your email for confirmation."
      : "You're on the pre-sale list. We saved your request.",
    data
  });
});

const listEventPresale = asyncHandler(async (req, res) => {
  const data = await eventPresaleService.listEventPresale(
    req.user.id,
    Number(req.params.eventId)
  );
  res.status(200).json({ success: true, data });
});

module.exports = {
  joinEventPresale,
  listEventPresale
};
