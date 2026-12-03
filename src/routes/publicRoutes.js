const express = require("express");
const rateLimit = require("express-rate-limit");
const validateRequest = require("../middleware/validateRequest");
const checkInAccessMiddleware = require("../middleware/checkInAccessMiddleware");
const {
  adminVerifyTicketSchema,
  adminCheckInTicketSchema
} = require("../validators/adminValidator");
const {
  publicCheckInLinkTokenSchema
} = require("../validators/eventCheckInLinkValidator");
const publicTicketQrController = require("../controllers/publicTicketQrController");
const publicCheckInController = require("../controllers/publicCheckInController");
const eventCheckInLinkController = require("../controllers/eventCheckInLinkController");

const router = express.Router();

const qrLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false
});

const checkInLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 180,
  standardHeaders: true,
  legacyHeaders: false
});

const checkInLinkInfoLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false
});

router.get("/ticket-qr/:code", qrLimiter, publicTicketQrController.getTicketQrPng);

// Validate a door-staff share link (no ticket scan yet).
router.get(
  "/check-in/link/:token",
  checkInLinkInfoLimiter,
  validateRequest(publicCheckInLinkTokenSchema),
  eventCheckInLinkController.getPublicLinkInfo
);

// Venue check-in: organizer/admin JWT, or active organizer check-in link token.
router.get(
  "/check-in/verify",
  checkInLimiter,
  checkInAccessMiddleware,
  validateRequest(adminVerifyTicketSchema),
  publicCheckInController.verifyTicket
);

router.post(
  "/check-in",
  checkInLimiter,
  checkInAccessMiddleware,
  validateRequest(adminCheckInTicketSchema),
  publicCheckInController.checkInTicket
);

module.exports = router;
