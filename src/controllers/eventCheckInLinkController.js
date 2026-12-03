const asyncHandler = require("../utils/asyncHandler");
const eventCheckInLinkService = require("../services/eventCheckInLinkService");

const listLinks = asyncHandler(async (req, res) => {
  const eventId = Number(req.validated.params.eventId);
  const data = await eventCheckInLinkService.listEventCheckInLinks(req.user.id, eventId);
  return res.status(200).json({
    success: true,
    data: data.links,
    meta: { quota: data.quota }
  });
});

const createLink = asyncHandler(async (req, res) => {
  const eventId = Number(req.validated.params.eventId);
  const result = await eventCheckInLinkService.createEventCheckInLink(req.user.id, eventId, {
    label: req.validated.body.label
  });
  return res.status(201).json({
    success: true,
    message: "Check-in link created. Share it only with trusted door staff.",
    data: result
  });
});

const revokeLink = asyncHandler(async (req, res) => {
  const eventId = Number(req.validated.params.eventId);
  const linkId = Number(req.validated.params.linkId);
  const result = await eventCheckInLinkService.revokeEventCheckInLink(req.user.id, eventId, linkId);
  return res.status(200).json({
    success: true,
    message: result.alreadyRevoked ? "Link was already revoked." : "Check-in link revoked.",
    data: result
  });
});

const activateLink = asyncHandler(async (req, res) => {
  const eventId = Number(req.validated.params.eventId);
  const linkId = Number(req.validated.params.linkId);
  const result = await eventCheckInLinkService.activateEventCheckInLink(
    req.user.id,
    eventId,
    linkId
  );
  return res.status(200).json({
    success: true,
    message: result.alreadyActive ? "Link is already active." : "Check-in link activated.",
    data: result
  });
});

const deleteLink = asyncHandler(async (req, res) => {
  const eventId = Number(req.validated.params.eventId);
  const linkId = Number(req.validated.params.linkId);
  const result = await eventCheckInLinkService.deleteEventCheckInLink(
    req.user.id,
    eventId,
    linkId
  );
  return res.status(200).json({
    success: true,
    message: "Check-in link deleted. It still counts toward this event’s link limit.",
    data: result
  });
});

const getPublicLinkInfo = asyncHandler(async (req, res) => {
  const data = await eventCheckInLinkService.getPublicCheckInLinkInfo(req.validated.params.token);
  return res.status(200).json({ success: true, data });
});

module.exports = {
  listLinks,
  createLink,
  revokeLink,
  activateLink,
  deleteLink,
  getPublicLinkInfo
};
