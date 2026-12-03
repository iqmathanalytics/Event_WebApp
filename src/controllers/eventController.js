const asyncHandler = require("../utils/asyncHandler");
const eventService = require("../services/eventService");

const submitEvent = asyncHandler(async (req, res) => {
  const result = await eventService.submitEvent(req.validated.body, req.user.id, { role: req.user.role });
  res.status(201).json({
    success: true,
    message: result.autoApproved ? "Event published and is now live" : "Event submitted for approval",
    data: result
  });
});

const approveEvent = asyncHandler(async (req, res) => {
  await eventService.approveEvent(
    Number(req.params.id),
    req.user.id,
    req.validated.body.note
  );
  res.status(200).json({
    success: true,
    message: "Event approved"
  });
});

const rejectEvent = asyncHandler(async (req, res) => {
  await eventService.rejectEvent(
    Number(req.params.id),
    req.user.id,
    req.validated.body.note
  );
  res.status(200).json({
    success: true,
    message: "Event rejected"
  });
});

const fetchEvents = asyncHandler(async (req, res) => {
  const result = await eventService.fetchEvents(req.validated.query, req.user);
  res.status(200).json({
    success: true,
    data: result
  });
});

const fetchEventById = asyncHandler(async (req, res) => {
  const result = await eventService.fetchEventById(req.params.id, req.user);
  res.status(200).json({
    success: true,
    data: result
  });
});

const fetchOwnEventById = asyncHandler(async (req, res) => {
  const result = await eventService.fetchEventById(req.params.id, req.user);
  res.status(200).json({
    success: true,
    data: result
  });
});

const fetchMySubmissions = asyncHandler(async (req, res) => {
  const rows = await eventService.fetchMySubmissions(req.user.id);
  res.status(200).json({
    success: true,
    data: rows
  });
});

const fetchFeaturedEvents = asyncHandler(async (req, res) => {
  const result = await eventService.fetchFeaturedEvents(
    {
      city: req.validated.query.city,
      limit: req.validated.query.limit
    },
    req.user
  );

  res.status(200).json({
    success: true,
    data: result
  });
});

const trackEventClick = asyncHandler(async (req, res) => {
  const result = await eventService.trackEventClick(req.params.id);
  res.status(200).json({ success: true, data: result });
});

const trackEventView = asyncHandler(async (req, res) => {
  const result = await eventService.trackEventView(req.params.id);
  res.status(200).json({ success: true, data: result });
});

const touchEventPresence = asyncHandler(async (req, res) => {
  const result = await eventService.touchEventPresence(req.params.id, req.validated.body || {});
  res.status(200).json({ success: true, data: result });
});

const editOwnEvent = asyncHandler(async (req, res) => {
  const result = await eventService.editOwnEvent(Number(req.params.id), req.user.id, req.validated.body, {
    role: req.user.role,
    organizerEnabled: req.user.organizer_enabled
  });
  res.status(200).json({
    success: true,
    message: "Event updated and published",
    data: result
  });
});

const deleteOwnEvent = asyncHandler(async (req, res) => {
  await eventService.deleteOwnEvent(Number(req.params.id), req.user.id);
  res.status(200).json({
    success: true,
    message: "Event deleted successfully"
  });
});

module.exports = {
  submitEvent,
  approveEvent,
  rejectEvent,
  fetchEvents,
  fetchEventById,
  fetchOwnEventById,
  fetchMySubmissions,
  editOwnEvent,
  deleteOwnEvent,
  fetchFeaturedEvents,
  trackEventClick,
  trackEventView,
  touchEventPresence
};
