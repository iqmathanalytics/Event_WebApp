const asyncHandler = require("../utils/asyncHandler");
const eventWaitlistService = require("../services/eventWaitlistService");

const joinEventWaitlist = asyncHandler(async (req, res) => {
  const data = await eventWaitlistService.joinEventWaitlist(
    Number(req.params.eventId),
    req.validated.body
  );
  res.status(201).json({
    success: true,
    message: data.email_sent
      ? "You're on the waitlist. Check your email for confirmation."
      : "You're on the waitlist. We saved your request.",
    data
  });
});

const listEventWaitlist = asyncHandler(async (req, res) => {
  const data = await eventWaitlistService.listEventWaitlist(
    req.user.id,
    Number(req.params.eventId)
  );
  res.status(200).json({ success: true, data });
});

module.exports = {
  joinEventWaitlist,
  listEventWaitlist
};
