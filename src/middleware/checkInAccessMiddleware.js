const jwt = require("jsonwebtoken");
const { jwt: jwtConfig } = require("../config/env");
const ApiError = require("../utils/ApiError");
const { findUserById } = require("../models/userModel");
const eventCheckInLinkService = require("../services/eventCheckInLinkService");

function readLinkToken(req) {
  const header = String(req.headers["x-check-in-link-token"] || "").trim();
  if (header) {
    return header;
  }
  const queryToken = String(req.query?.link_token || "").trim();
  if (queryToken) {
    return queryToken;
  }
  const bodyToken = String(req.body?.link_token || "").trim();
  if (bodyToken) {
    return bodyToken;
  }
  return "";
}

async function resolveStaffActor(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }

  let decoded;
  try {
    decoded = jwt.verify(authHeader.split(" ")[1], jwtConfig.accessSecret);
  } catch (_err) {
    throw new ApiError(401, "Unauthorized: invalid token");
  }

  const id = decoded?.id;
  const role = decoded?.role;
  if (!id) {
    throw new ApiError(401, "Unauthorized");
  }

  req.user = decoded;

  if (role === "admin") {
    return { type: "admin", userId: id };
  }

  const user = await findUserById(id);
  if (!user || !user.is_active) {
    throw new ApiError(403, "Account is deactivated");
  }

  const canCheckIn =
    user.role === "admin" ||
    user.role === "organizer" ||
    user.organizer_enabled === 1 ||
    user.organizer_enabled === true;

  if (!canCheckIn) {
    throw new ApiError(403, "Staff or organizer sign-in is required for venue check-in.");
  }

  return {
    type: user.role === "admin" ? "admin" : "organizer",
    userId: user.id
  };
}

async function resolveLinkActor(req) {
  const rawToken = readLinkToken(req);
  if (!rawToken) {
    return null;
  }

  const row = await eventCheckInLinkService.resolveActiveCheckInLink(rawToken);
  return {
    type: "link",
    linkId: row.id,
    eventId: Number(row.event_id),
    userId: Number(row.owner_user_id),
    label: row.label || "Door staff",
    eventTitle: row.event_title || null
  };
}

/**
 * Venue check-in access:
 * - Organizer/admin JWT (existing), or
 * - Active organizer-generated check-in link token (door staff).
 */
async function checkInAccessMiddleware(req, _res, next) {
  try {
    const linkActor = await resolveLinkActor(req);
    if (linkActor) {
      req.checkInActor = linkActor;
      return next();
    }

    const staffActor = await resolveStaffActor(req);
    if (staffActor) {
      req.checkInActor = staffActor;
      return next();
    }

    return next(
      new ApiError(401, "Sign in as staff, or open a valid check-in link from the organizer.")
    );
  } catch (err) {
    return next(err);
  }
}

module.exports = checkInAccessMiddleware;
