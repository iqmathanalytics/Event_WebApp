const {
  BRAND_NAME,
  BRAND_TAGLINE,
  BRAND_SUPPORT_EMAIL,
  brandLogoEmailUrl,
  dashboardUrl,
  eventDetailUrl
} = require("./brandEmail");

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatUsd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) {
    return "$0.00";
  }
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

function formatDateUs(iso) {
  if (!iso) {
    return "—";
  }
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) {
    return String(iso);
  }
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function paymentStatusLabel(status) {
  const s = String(status || "").toLowerCase();
  if (s === "paid") {
    return "Confirmed · Paid";
  }
  if (s === "free") {
    return "Confirmed · Complimentary";
  }
  if (s === "pending") {
    return "Pending";
  }
  return "Confirmed";
}

/** Guest-facing ticket terms for booking confirmation emails (shown below the entry QR). */
function bookingTermsOfUseSections() {
  const privacyUrl = dashboardUrl("/privacy");
  return [
    {
      title: "All Sales Are Final",
      body:
        "Tickets cannot be refunded, returned, exchanged, or cancelled, except as expressly provided in these terms or required by applicable law."
    },
    {
      title: "Service Fees",
      body:
        "A service fee may apply to each ticket. Mandatory fees will be included in the total ticket price displayed upfront. Please review the total amount before completing your payment."
    },
    {
      title: "Event Cancellation",
      body:
        "If an event is cancelled, We will refund the face value of the ticket. Service fees are non-refundable unless otherwise required by applicable law."
    },
    {
      title: "Tickets and Identification",
      body:
        "You must present a valid ticket and identification document at the venue entrance. By presenting identification, you confirm that the information it contains is accurate and current."
    },
    {
      title: "Personal Belongings and Liability",
      body:
        "To the extent permitted by applicable law, the organizer/host is not responsible for personal injury, financial loss, or belongings lost, stolen, or misplaced at the venue. Claims for reimbursement will not be accepted where liability is lawfully excluded. Nothing in these terms excludes liability that cannot legally be excluded."
    },
    {
      title: "Ticket Redemption",
      body:
        "Tickets cannot be redeemed for cash, credits, or other benefits, except for refunds permitted under these terms or required by law."
    },
    {
      title: "Payment Questions and Disputes",
      body:
        "Please contact us for assistance with payment or billing concerns. Nothing in these terms limits your rights to dispute a transaction under applicable law or applicable payment-provider rules."
    },
    {
      title: "Acceptance of Terms",
      body: `By purchasing, receiving, or using a ticket, you agree to these Terms of Use and acknowledge the ${BRAND_NAME} Privacy Policy (${privacyUrl}).`
    },
    {
      title: "Arrival and Late Admission",
      body:
        "Please arrive at least 30 minutes before the scheduled event start time. The organizer/host reserves the right to deny admission to attendees arriving 15 minutes or more after the scheduled start time. No refund will be issued for admission denied under this policy, except where required by applicable law."
    }
  ];
}

function bookingTermsOfUseText() {
  const termsUrl = dashboardUrl("/terms");
  const privacyUrl = dashboardUrl("/privacy");
  const lines = [
    "Terms and Conditions",
    ...bookingTermsOfUseSections().map((section) => `${section.title}\n${section.body}`)
  ];
  lines.push(`Full terms: ${termsUrl}`);
  lines.push(`Privacy policy: ${privacyUrl}`);
  return lines.join("\n\n");
}

function bookingTermsOfUseHtml() {
  const termsUrl = dashboardUrl("/terms");
  const privacyUrl = dashboardUrl("/privacy");
  const sections = bookingTermsOfUseSections()
    .map((section) => {
      const bodyHtml =
        section.title === "Acceptance of Terms"
          ? `By purchasing, receiving, or using a ticket, you agree to these Terms of Use and acknowledge the ${escapeHtml(BRAND_NAME)} <a href="${escapeHtml(privacyUrl)}" style="color:#e11d48;font-weight:700;text-decoration:none;">Privacy Policy</a>.`
          : escapeHtml(section.body);
      return `
        <div style="margin:0 0 12px;">
          <div style="font-size:12px;font-weight:800;color:#0f172a;margin:0 0 4px;">${escapeHtml(section.title)}</div>
          <p style="margin:0;font-size:12px;line-height:1.55;color:#475569;">${bodyHtml}</p>
        </div>`;
    })
    .join("");
  return `
    <div style="margin:18px 0 0;padding:16px 16px 14px;border:1px solid #e2e8f0;border-radius:16px;background:#f8fafc;text-align:left;">
      <div style="font-size:11px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#64748b;margin:0 0 12px;">Terms and Conditions</div>
      ${sections}
      <p style="margin:4px 0 0;font-size:11px;line-height:1.5;color:#64748b;">
        Full policies:
        <a href="${escapeHtml(termsUrl)}" style="color:#e11d48;font-weight:700;text-decoration:none;">Terms</a>
        ·
        <a href="${escapeHtml(privacyUrl)}" style="color:#e11d48;font-weight:700;text-decoration:none;">Privacy</a>
      </p>
    </div>`;
}

/**
 * Shared Book My Tickets email shell (Brevo HTML).
 */
function buildLayout({
  preheader = "",
  eyebrow,
  title,
  subtitle,
  rows = [],
  highlights = [],
  ticketBlocks = [],
  extraHtml = "",
  bottomHtml = "",
  ctaLabel,
  ctaUrl,
  footerNote,
  headerTone = "rose",
  qrImageUrl = null,
  qrCaption = "Entry QR — staff will scan this at the door"
}) {
  const logoUrl = brandLogoEmailUrl();
  const headerGrad =
    headerTone === "emerald"
      ? "linear-gradient(135deg, #064e3b 0%, #0f766e 55%, #134e4a 100%)"
      : headerTone === "violet"
        ? "linear-gradient(135deg, #312e81 0%, #5b21b6 55%, #1e1b4b 100%)"
        : "linear-gradient(135deg, #881337 0%, #be123c 42%, #0f172a 100%)";

  const safeRows = (Array.isArray(rows) ? rows : []).filter((r) => r && r.label && r.value != null && r.value !== "");
  const rowsHtml = safeRows
    .map(
      (r) => `
      <tr>
        <td style="padding:11px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px 0 0 12px;width:36%;vertical-align:top;font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#64748b;">
          ${escapeHtml(r.label)}
        </td>
        <td style="padding:11px 14px;background:#ffffff;border:1px solid #e2e8f0;border-left:0;border-radius:0 12px 12px 0;vertical-align:top;font-size:14px;font-weight:600;color:#0f172a;line-height:1.45;">
          ${escapeHtml(r.value)}
        </td>
      </tr>
      <tr><td colspan="2" style="height:8px;font-size:0;line-height:0;">&nbsp;</td></tr>`
    )
    .join("");

  const highlightsHtml = (Array.isArray(highlights) ? highlights : [])
    .filter(Boolean)
    .slice(0, 3)
    .map(
      (item) => `
      <td style="width:33.33%;padding:0 5px 10px 0;vertical-align:top;">
        <div style="border:1px solid #fecdd3;border-radius:14px;background:linear-gradient(180deg,#fff1f2,#ffffff);padding:12px 12px 10px;min-height:72px;">
          <div style="font-size:12px;line-height:1.5;color:#334155;font-weight:500;">${escapeHtml(item)}</div>
        </div>
      </td>`
    )
    .join("");

  const ticketBlocksHtml = (Array.isArray(ticketBlocks) ? ticketBlocks : [])
    .map((block) => {
      const tone = block.tone || "standard";
      const border = tone === "luxe" ? "#fbbf24" : tone === "premium" ? "#a78bfa" : "#7dd3fc";
      const bg =
        tone === "luxe"
          ? "linear-gradient(135deg,#fffbeb,#fef3c7)"
          : tone === "premium"
            ? "linear-gradient(135deg,#f5f3ff,#ede9fe)"
            : "linear-gradient(135deg,#f0f9ff,#e0f2fe)";
      return `
      <div style="margin-bottom:8px;border:1px solid ${border};border-radius:14px;background:${bg};padding:12px 14px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          <tr>
            <td style="vertical-align:top;">
              <span style="display:inline-block;margin-bottom:4px;padding:2px 8px;border-radius:999px;background:#0f172a;color:#fff;font-size:9px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;">${escapeHtml(block.badge || "Ticket")}</span>
              <div style="font-size:14px;font-weight:800;color:#0f172a;">${escapeHtml(block.name)}</div>
              <div style="margin-top:2px;font-size:12px;color:#475569;">${escapeHtml(block.meta || "")}</div>
            </td>
            <td style="vertical-align:top;text-align:right;white-space:nowrap;">
              <div style="font-size:15px;font-weight:800;color:#0f172a;">${escapeHtml(block.price || "")}</div>
            </td>
          </tr>
        </table>
      </div>`;
    })
    .join("");

  const qrHtml = qrImageUrl
    ? `<div style="margin:20px 0 8px;text-align:center;">
        <p style="margin:0 0 10px;font-size:12px;font-weight:600;color:#64748b;">${escapeHtml(qrCaption)}</p>
        <img src="${escapeHtml(qrImageUrl)}" alt="Ticket QR code" width="200" height="200" style="display:inline-block;width:200px;height:200px;border:8px solid #ffffff;border-radius:16px;box-shadow:0 8px 24px rgba(15,23,42,0.12);" />
      </div>`
    : "";

  const ctaHtml =
    ctaUrl && ctaLabel
      ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:22px;">
          <tr>
            <td style="border-radius:999px;background:linear-gradient(135deg,#e11d48,#be123c);">
              <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:14px 28px;font-size:14px;font-weight:800;color:#ffffff;text-decoration:none;letter-spacing:0.02em;">${escapeHtml(ctaLabel)} →</a>
            </td>
          </tr>
        </table>`
      : "";

  const preheaderHtml = String(preheader || "").trim()
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#f1f5f9;">${escapeHtml(preheader)}</div>`
    : "";

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#eef2f7;font-family:Segoe UI,Inter,Helvetica,Arial,sans-serif;color:#0f172a;">
  ${preheaderHtml}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#eef2f7;">
    <tr><td align="center" style="padding:28px 14px 36px;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;">
        <tr>
          <td style="padding:0 0 14px;text-align:center;">
            <img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(BRAND_NAME)}" width="120" style="display:inline-block;max-width:120px;height:auto;border:0;" />
          </td>
        </tr>
        <tr>
          <td style="border-radius:24px;overflow:hidden;border:1px solid #e2e8f0;background:#ffffff;box-shadow:0 18px 48px rgba(15,23,42,0.08);">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
              <tr>
                <td style="padding:26px 28px 22px;background:${headerGrad};color:#ffffff;">
                  <div style="font-size:10px;font-weight:800;letter-spacing:0.14em;text-transform:uppercase;opacity:0.88;">${escapeHtml(eyebrow)}</div>
                  <h1 style="margin:10px 0 8px;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.02em;">${escapeHtml(title)}</h1>
                  <p style="margin:0;font-size:14px;line-height:1.6;color:rgba(255,255,255,0.92);">${escapeHtml(subtitle)}</p>
                </td>
              </tr>
              <tr>
                <td style="padding:24px 26px 28px;">
                  ${highlightsHtml ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:18px;"><tr>${highlightsHtml}</tr></table>` : ""}
                  ${ticketBlocksHtml ? `<div style="margin-bottom:16px;">${ticketBlocksHtml}</div>` : ""}
                  ${rowsHtml ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:4px;">${rowsHtml}</table>` : ""}
                  ${extraHtml || ""}
                  ${qrHtml}
                  ${bottomHtml || ""}
                  ${ctaHtml}
                  <p style="margin:24px 0 0;font-size:12px;line-height:1.55;color:#64748b;">${escapeHtml(footerNote || `You're receiving this because you use ${BRAND_NAME}.`)}</p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:16px 8px 0;text-align:center;font-size:11px;line-height:1.5;color:#94a3b8;">
            <strong style="color:#64748b;">${escapeHtml(BRAND_NAME)}</strong> · ${escapeHtml(BRAND_TAGLINE)}<br/>
            <a href="mailto:${escapeHtml(BRAND_SUPPORT_EMAIL)}" style="color:#e11d48;text-decoration:none;">${escapeHtml(BRAND_SUPPORT_EMAIL)}</a>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

function buildWelcomeEmail({
  firstName,
  signedUpWithGoogle = false,
  guestCheckout = false,
  loginEmail = null,
  temporaryPassword = null
}) {
  const safeFirstName = String(firstName || "there").trim() || "there";
  const subject = `Welcome to ${BRAND_NAME}, ${safeFirstName}!`;

  const signupLine = guestCheckout && temporaryPassword
    ? "We created a My Hub account from your guest booking. Sign in with the password below to open your dashboard and tickets."
    : signedUpWithGoogle
      ? "Your account is ready — you signed up with Google and can start exploring right away."
      : "Your account is ready — sign in anytime to discover events and book tickets on-site.";

  const textLines = [
    `Hi ${safeFirstName},`,
    "",
    `Welcome to ${BRAND_NAME} — ${BRAND_TAGLINE}.`,
    signupLine,
    ""
  ];
  if (guestCheckout && loginEmail && temporaryPassword) {
    textLines.push(
      `Sign in: ${dashboardUrl("/login?next=/dashboard/user")}`,
      `Email: ${loginEmail}`,
      `Password: ${temporaryPassword}`,
      "",
      "Use these details to open My Hub and see your tickets right away.",
      "If you forget this password later, use Forgot password on the login page.",
      ""
    );
  }
  textLines.push(
    `Explore events: ${dashboardUrl("/events")}`,
    `Your dashboard: ${dashboardUrl("/dashboard/user")}`,
    "",
    "See you inside,",
    `${BRAND_NAME} Team`
  );

  const rows = [
    { label: "Account", value: "Active" },
    ...(guestCheckout && loginEmail ? [{ label: "Login email", value: loginEmail }] : []),
    ...(guestCheckout && temporaryPassword
      ? [{ label: "Password", value: temporaryPassword }]
      : []),
    { label: "Sign-in", value: signedUpWithGoogle ? "Google" : "Email & password" },
    { label: "Support", value: BRAND_SUPPORT_EMAIL }
  ];

  const guestLoginUrl = loginEmail
    ? dashboardUrl(`/login?next=${encodeURIComponent("/dashboard/user")}&email=${encodeURIComponent(loginEmail)}`)
    : dashboardUrl("/login?next=/dashboard/user");

  const html = buildLayout({
    preheader: guestCheckout
      ? `Your ${BRAND_NAME} password is ready. Sign in to see your tickets.`
      : `Welcome to ${BRAND_NAME}. Your account is active.`,
    eyebrow: "Welcome aboard",
    title: `Hi ${safeFirstName}, you're in.`,
    subtitle: signupLine,
    headerTone: "rose",
    highlights: [
      "Browse curated events, deals, and creator spotlights",
      "Book platform tickets in a few taps when events sell on-site",
      guestCheckout
        ? "Sign in with the password in this email to open My Hub immediately"
        : "Save favorites and manage bookings from My Hub",
      guestCheckout ? "Forgot it later? Use Forgot password on the login page" : null
    ].filter(Boolean),
    rows,
    ctaLabel: guestCheckout ? "Sign in to My Hub" : `Explore ${BRAND_NAME}`,
    ctaUrl: guestCheckout ? guestLoginUrl : dashboardUrl("/events"),
    footerNote: guestCheckout
      ? `This password is for your first sign-in. You can reset it anytime from the login page. Questions? ${BRAND_SUPPORT_EMAIL}`
      : `Questions? Reply to this email or write to ${BRAND_SUPPORT_EMAIL}. If you didn't create this account, contact us right away.`
  });

  return { subject, text: textLines.join("\n"), html };
}

function buildApprovalEmail({ listingType, recipientName, title, details, reviewNote }) {
  const normalizedType = String(listingType || "").toLowerCase();
  const typeLabel =
    normalizedType === "events"
      ? "Event"
      : normalizedType === "influencers"
        ? "Influencer profile"
        : normalizedType === "deals"
          ? "Deal"
          : "Listing";
  const safeRecipient = String(recipientName || "there").trim() || "there";
  const subject = `Your ${typeLabel.toLowerCase()} is live on ${BRAND_NAME}`;

  const text = [
    `Hi ${safeRecipient},`,
    "",
    `Great news — your ${typeLabel.toLowerCase()} has been approved on ${BRAND_NAME}.`,
    `Title: ${title || "Untitled"}`,
    ...(Array.isArray(details) ? details.map((d) => `${d.label}: ${d.value}`) : []),
    ...(reviewNote ? ["", `Note from our team: ${reviewNote}`] : []),
    "",
    `View your dashboard: ${dashboardUrl("/dashboard/user")}`
  ].join("\n");

  const html = buildLayout({
    preheader: `${typeLabel} approved — now live on ${BRAND_NAME}.`,
    eyebrow: "Approved & live",
    title: `Your ${typeLabel.toLowerCase()} is published`,
    subtitle: `Hi ${safeRecipient}, moderation is complete. Guests can now discover your ${typeLabel.toLowerCase()} on ${BRAND_NAME}.`,
    headerTone: "emerald",
    highlights: [
      "Your listing is visible on the public site",
      "Share the event page link to drive more views",
      "Update details anytime from your organizer dashboard"
    ],
    rows: [
      { label: "Status", value: "Approved · Live" },
      { label: `${typeLabel} title`, value: title || "Untitled" },
      ...(Array.isArray(details) ? details : []),
      ...(reviewNote ? [{ label: "Team note", value: reviewNote }] : [])
    ],
    ctaLabel: "Open My Hub",
    ctaUrl: dashboardUrl("/dashboard/user"),
    footerNote: "Keep your listing fresh — accurate dates, images, and ticket info help guests book with confidence."
  });

  return { subject, text, html };
}

function buildBookingConfirmationEmail({
  guestName,
  eventTitle,
  event,
  bookingId,
  selectedDates,
  totalDays,
  attendeeCount,
  selectedSeatsLabel = "",
  ticketBlocks,
  subtotalAmount,
  discountAmount,
  totalAmount,
  couponCode,
  paymentStatus,
  qrImageUrl = null,
  isGuestBooking = false
}) {
  const safeName = String(guestName || "there").trim() || "there";
  const datesLabel = (selectedDates || []).map(formatDateUs).join(", ") || "See your booking";
  const seatsLabel = String(selectedSeatsLabel || "").trim();
  const subject = `You're booked — ${eventTitle || "your event"} · ${BRAND_NAME}`;
  const eventUrl = event ? eventDetailUrl(event) : dashboardUrl("/events");
  const createAccountUrl = dashboardUrl("/login?next=/dashboard/user");
  const guestAccountLine =
    "We created a My Hub account for you. Check your welcome email for the sign-in password, then open My Hub to see this booking. You can reset that password anytime from the login page.";

  const totalLine = formatUsd(totalAmount);
  const discount = Number(discountAmount) || 0;
  const payLabel = paymentStatusLabel(paymentStatus);

  const text = [
    `Hi ${safeName},`,
    "",
    `Your ticket booking is confirmed on ${BRAND_NAME}.`,
    `Event: ${eventTitle || "Event"}`,
    `Show date(s): ${datesLabel}`,
    `Tickets: ${attendeeCount || 0}`,
    seatsLabel ? `Seats: ${seatsLabel}` : "",
    `Total: ${totalLine}`,
    discount > 0 ? `Discount: ${formatUsd(discount)}${couponCode ? ` (${couponCode})` : ""}` : "",
    `Status: ${payLabel}`,
    `Booking reference: #${bookingId}`,
    qrImageUrl ? "Your entry QR code is shown in this email." : "",
    isGuestBooking ? guestAccountLine : "",
    isGuestBooking ? `Sign in to My Hub: ${createAccountUrl}` : "",
    "",
    `View event: ${eventUrl}`,
    `My bookings: ${dashboardUrl("/dashboard/user")}`,
    "",
    bookingTermsOfUseText(),
    "",
    `${BRAND_NAME} Team`
  ]
    .filter(Boolean)
    .join("\n");

  const rows = [
    { label: "Booking ref", value: `#${bookingId}` },
    { label: "Status", value: payLabel },
    { label: "Event", value: eventTitle || "Event" },
    { label: "Show date(s)", value: datesLabel },
    { label: "Tickets", value: String(attendeeCount || 0) },
    ...(seatsLabel ? [{ label: "Seats", value: seatsLabel }] : []),
    ...(totalDays > 1 ? [{ label: "Show days", value: String(totalDays) }] : []),
    { label: "Total paid", value: totalLine }
  ];
  if (discount > 0) {
    rows.push({ label: "You saved", value: `${formatUsd(discount)}${couponCode ? ` · ${couponCode}` : ""}` });
  }

  const html = buildLayout({
    preheader: `Booking confirmed for ${eventTitle || "your event"}.`,
    eyebrow: "Booking confirmed",
    title: "You're all set for the show",
    subtitle: qrImageUrl
      ? `Hi ${safeName}, your tickets are confirmed. Show the QR code below at the venue for entry.`
      : `Hi ${safeName}, your tickets are confirmed. Keep this email for your records.`,
    headerTone: "violet",
    ticketBlocks: ticketBlocks || [],
    rows,
    qrImageUrl,
    qrCaption: "Scan at entry · keep this email handy",
    highlights: isGuestBooking
      ? [
          "We created a My Hub account for you — your password is in the welcome email.",
          "Sign in to see this booking, then use Forgot password anytime if you need a new one."
        ]
      : [],
    ctaLabel: isGuestBooking ? "Sign in to My Hub" : "View my bookings",
    ctaUrl: isGuestBooking ? createAccountUrl : dashboardUrl("/dashboard/user"),
    footerNote: `Need help? Contact ${BRAND_SUPPORT_EMAIL}. Present your QR code at the event for check-in.`,
    bottomHtml: bookingTermsOfUseHtml()
  });

  return { subject, text, html };
}

function buildOrganizerBookingNotificationEmail({
  organizerName,
  eventTitle,
  event,
  bookingId,
  guestName,
  guestEmail,
  guestPhone,
  selectedDates,
  totalDays,
  attendeeCount,
  selectedSeatsLabel = "",
  ticketBlocks,
  subtotalAmount,
  discountAmount,
  totalAmount,
  couponCode,
  paymentStatus,
  isGuestBooking = false
}) {
  const safeOrganizer = String(organizerName || "there").trim() || "there";
  const datesLabel = (selectedDates || []).map(formatDateUs).join(", ") || "—";
  const seatsLabel = String(selectedSeatsLabel || "").trim();
  const guestLabel = String(guestName || "Guest").trim() || "Guest";
  const subject = `New booking (${guestLabel}) — ${eventTitle || "your event"}`;
  const totalLine = formatUsd(totalAmount);
  const discount = Number(discountAmount) || 0;
  const payLabel = paymentStatusLabel(paymentStatus);

  const text = [
    `Hi ${safeOrganizer},`,
    "",
    `You have a new ticket booking on ${BRAND_NAME}.`,
    `Event: ${eventTitle || "Event"}`,
    `Guest: ${guestLabel}`,
    `Email: ${guestEmail || "—"}`,
    guestPhone ? `Phone: ${guestPhone}` : "",
    `Show date(s): ${datesLabel}`,
    `Tickets: ${attendeeCount || 0}`,
    seatsLabel ? `Seats: ${seatsLabel}` : "",
    `Total: ${totalLine}`,
    discount > 0 ? `Discount: ${formatUsd(discount)}${couponCode ? ` (${couponCode})` : ""}` : "",
    `Status: ${payLabel}`,
    `Booking reference: #${bookingId}`,
    isGuestBooking ? "Booked via guest checkout." : "",
    "",
    `Organizer dashboard: ${dashboardUrl("/dashboard/organizer")}`,
    "",
    `${BRAND_NAME} Team`
  ]
    .filter(Boolean)
    .join("\n");

  const rows = [
    { label: "Booking ref", value: `#${bookingId}` },
    { label: "Status", value: payLabel },
    { label: "Guest", value: guestLabel },
    { label: "Guest email", value: guestEmail || "—" },
    ...(guestPhone ? [{ label: "Guest phone", value: guestPhone }] : []),
    { label: "Event", value: eventTitle || "Event" },
    { label: "Show date(s)", value: datesLabel },
    { label: "Tickets", value: String(attendeeCount || 0) },
    ...(seatsLabel ? [{ label: "Seats", value: seatsLabel }] : []),
    ...(totalDays > 1 ? [{ label: "Show days", value: String(totalDays) }] : []),
    { label: "Total", value: totalLine }
  ];
  if (discount > 0) {
    rows.push({ label: "Discount", value: `${formatUsd(discount)}${couponCode ? ` · ${couponCode}` : ""}` });
  }
  if (isGuestBooking) {
    rows.push({ label: "Checkout", value: "Guest checkout" });
  }

  const html = buildLayout({
    preheader: `New booking for ${eventTitle || "your event"}.`,
    eyebrow: "New booking",
    title: "Someone just booked your event",
    subtitle: `Hi ${safeOrganizer}, a guest completed checkout for ${eventTitle || "your event"}. Details are below.`,
    headerTone: "emerald",
    ticketBlocks: ticketBlocks || [],
    rows,
    ctaLabel: "Open organizer dashboard",
    ctaUrl: dashboardUrl("/dashboard/organizer"),
    footerNote: `Manage bookings and analytics from your organizer dashboard. Questions? ${BRAND_SUPPORT_EMAIL}`
  });

  return { subject, text, html };
}

function buildContactAdminEmail({ contactId, name, email, subject: topic, message }) {
  const subject = `[${BRAND_NAME} Contact] ${topic}`;
  const text = [
    `New message on ${BRAND_NAME} contact form (#${contactId})`,
    "",
    `From: ${name} <${email}>`,
    `Subject: ${topic}`,
    "",
    message
  ].join("\n");

  const html = buildLayout({
    preheader: `New contact form message: ${topic}`,
    eyebrow: "New contact message",
    title: "Someone reached out",
    subtitle: `A visitor submitted the contact form on ${BRAND_NAME}. Reply directly to their email.`,
    headerTone: "rose",
    rows: [
      { label: "Reference", value: `#${contactId}` },
      { label: "From", value: `${name} <${email}>` },
      { label: "Subject", value: topic },
      { label: "Message", value: message }
    ],
    footerNote: "Reply to the sender's email address to respond."
  });

  return { subject, text, html };
}

function ticketBlocksFromCart(cart, totalDays, selectedSeats = []) {
  const days = Math.max(1, Number(totalDays) || 1);
  const seats = Array.isArray(selectedSeats) ? selectedSeats : [];
  const seatLabels = seats
    .map((seat) => (typeof seat === "string" ? seat.trim() : String(seat?.label || "").trim()))
    .filter(Boolean);
  const allSeatsOneTier = cart?.length === 1 && seatLabels.length > 0;

  return (cart || []).map((row, index) => {
    const qty = Number(row.quantity) || 0;
    const unit = Number(row.unit_price) || 0;
    const line = unit * qty * days;
    let tone = "standard";
    const name = String(row.level_name || "Ticket").toLowerCase();
    if (/\b(vip|platinum|gold|luxe)\b/.test(name)) {
      tone = "luxe";
    } else if (/\b(premium|plus|preferred)\b/.test(name)) {
      tone = "premium";
    } else if (index === 1) {
      tone = "premium";
    } else if (index >= 2) {
      tone = "luxe";
    }

    let seatMeta = "";
    if (allSeatsOneTier) {
      seatMeta = ` · Seats: ${seatLabels.join(", ")}`;
    } else if (seatLabels.length && cart.length > 1) {
      const levelKey = String(row.level_name || "").trim().toLowerCase();
      const matched = seats
        .filter((seat) => {
          const category = String(seat?.category_label || "").trim().toLowerCase();
          const label = String(seat?.label || "").trim().toLowerCase();
          return (
            (category && category === levelKey) ||
            (levelKey && label.startsWith(`${levelKey}-`)) ||
            (levelKey && label.startsWith(`${levelKey} `))
          );
        })
        .map((seat) => String(seat.label || "").trim())
        .filter(Boolean);
      if (matched.length) {
        seatMeta = ` · Seats: ${matched.join(", ")}`;
      }
    }

    return {
      tone,
      badge: tone === "luxe" ? "Luxe" : tone === "premium" ? "Premium" : "Standard",
      name: row.level_name || "Ticket",
      meta: `${qty} ticket${qty === 1 ? "" : "s"}${days > 1 ? ` · ${days} show days` : ""}${unit > 0 ? ` · ${formatUsd(unit)} each` : ""}${seatMeta}`,
      price: line > 0 ? formatUsd(line) : ""
    };
  });
}

function buildPlatformTicketRequestAdminEmail({
  requestId,
  name,
  email,
  mobileNumber,
  organizationName,
  message
}) {
  const subject = `[${BRAND_NAME}] On-site ticket sales request #${requestId}`;
  const text = [
    `New on-site ticket sales request (#${requestId})`,
    "",
    `Name: ${name}`,
    `Email: ${email}`,
    mobileNumber ? `Phone: ${mobileNumber}` : null,
    organizationName ? `Organization: ${organizationName}` : null,
    "",
    message
  ]
    .filter(Boolean)
    .join("\n");

  const html = buildLayout({
    preheader: `${name} requested on-site ticket hosting`,
    eyebrow: "On-site tickets",
    title: "New hosting request",
    subtitle: `Review this request in the admin dashboard under Ticket access, then approve to enable on-site sales for the organizer.`,
    headerTone: "violet",
    rows: [
      { label: "Reference", value: `#${requestId}` },
      { label: "Name", value: name },
      { label: "Email", value: email },
      { label: "Phone", value: mobileNumber || "—" },
      { label: "Organization", value: organizationName || "—" },
      { label: "Message", value: message }
    ],
    ctaLabel: "Open admin dashboard",
    ctaUrl: dashboardUrl("/dashboard/admin"),
    footerNote: "Approve the request to enable on-site ticket sales for this user."
  });

  return { subject, text, html };
}

function buildPlatformTicketRequestUserEmail({ name, approved, note }) {
  if (approved === true) {
    const subject = `${BRAND_NAME} — on-site ticket sales enabled`;
    const text = [
      `Hi ${name},`,
      "",
      "Your request to host ticket sales on Book My Tickets has been approved.",
      "Open your dashboard and choose “On this site” when posting an event — the option appears right away.",
      "",
      `Questions? ${BRAND_SUPPORT_EMAIL}`
    ].join("\n");
    const html = buildLayout({
      preheader: "You can now sell tickets on-site",
      eyebrow: "Approved",
      title: "You're cleared for on-site tickets",
      subtitle: "Post or edit an event and select on-site checkout — your dashboard updates automatically after approval.",
      headerTone: "emerald",
      rows: [{ label: "Next step", value: "Open your dashboard and post an event with on-site tickets." }],
      ctaLabel: "Go to dashboard",
      ctaUrl: dashboardUrl("/dashboard/user"),
      footerNote: `Need help? ${BRAND_SUPPORT_EMAIL}`
    });
    return { subject, text, html };
  }

  if (approved === false) {
    const subject = `${BRAND_NAME} — on-site ticket request update`;
    const text = [
      `Hi ${name},`,
      "",
      "We reviewed your request to host on-site ticket sales and are unable to approve it at this time.",
      note ? `Note from our team: ${note}` : null,
      "",
      `You can reply to ${BRAND_SUPPORT_EMAIL} if you have questions.`
    ]
      .filter(Boolean)
      .join("\n");
    const html = buildLayout({
      preheader: "Update on your hosting request",
      eyebrow: "Request update",
      title: "Request not approved",
      subtitle: "You may submit a new request later with more detail about your events.",
      headerTone: "rose",
      rows: note ? [{ label: "Note", value: note }] : [],
      footerNote: `Contact ${BRAND_SUPPORT_EMAIL} with questions.`
    });
    return { subject, text, html };
  }

  const subject = `${BRAND_NAME} — we received your on-site ticket request`;
  const text = [
    `Hi ${name},`,
    "",
    "Thanks for your interest in hosting ticket sales on Book My Tickets.",
    "Our team will review your request and email you when a decision is made.",
    "",
    `Questions? ${BRAND_SUPPORT_EMAIL}`
  ].join("\n");
  const html = buildLayout({
    preheader: "Request received",
    eyebrow: "Request received",
    title: "Thanks — we're reviewing your request",
    subtitle: "You'll get another email when an admin approves or responds.",
    headerTone: "violet",
    footerNote: `Questions? ${BRAND_SUPPORT_EMAIL}`
  });
  return { subject, text, html };
}

function buildAnalyticsShareInviteEmail({
  inviteeName,
  ownerName,
  eventTitle,
  acceptUrl
}) {
  const name = String(inviteeName || "there").trim() || "there";
  const owner = String(ownerName || "An organizer").trim() || "An organizer";
  const title = String(eventTitle || "an event").trim() || "an event";
  const url = String(acceptUrl || "").trim();
  const subject = `${owner} invited you to view event analytics on ${BRAND_NAME}`;
  const text = [
    `Hi ${name},`,
    "",
    `${owner} invited you to view performance analytics for "${title}" on ${BRAND_NAME}.`,
    "Access is granted only after you accept this invitation.",
    url ? `Accept invitation: ${url}` : null,
    "",
    `If you did not expect this, you can ignore this email.`,
    "",
    `Questions? ${BRAND_SUPPORT_EMAIL}`
  ]
    .filter(Boolean)
    .join("\n");
  const html = buildLayout({
    preheader: `${owner} shared event analytics with you`,
    eyebrow: "Analytics invite",
    title: "You're invited to view event analytics",
    subtitle: `${owner} wants to share performance insights for ${title}. Accept to open Shared with me in Event Analytics.`,
    headerTone: "violet",
    rows: [
      { label: "Event", value: title },
      { label: "Invited by", value: owner },
      { label: "Access", value: "View-only analytics after you accept" }
    ],
    highlights: [
      "See traffic, bookings, and audience insights for this event only.",
      "You cannot edit the event, bookings, or coupons.",
      "Accepting unlocks Event Analytics for your account."
    ],
    ctaLabel: "Accept invitation",
    ctaUrl: url || dashboardUrl("/dashboard/organizer?section=shared"),
    footerNote: `If you did not expect this invite, ignore this email. Need help? ${BRAND_SUPPORT_EMAIL}`
  });
  return { subject, text, html };
}

function buildVendorShareInviteEmail({
  inviteeName,
  ownerName,
  eventTitle,
  acceptUrl,
  shareUrl
}) {
  const name = String(inviteeName || "there").trim() || "there";
  const owner = String(ownerName || "An organizer").trim() || "An organizer";
  const title = String(eventTitle || "an event").trim() || "an event";
  const url = String(acceptUrl || "").trim();
  const link = String(shareUrl || "").trim();
  const subject = `${owner} shared a partner link for "${title}" on ${BRAND_NAME}`;
  const text = [
    `Hi ${name},`,
    "",
    `${owner} invited you to track results for "${title}" on ${BRAND_NAME}.`,
    link ? `Share this event link with your audience: ${link}` : null,
    "Accept the invitation to open your Vendor dashboard — visits, bookings, and revenue from your link only.",
    url ? `Accept invitation: ${url}` : null,
    "",
    `If you did not expect this, you can ignore this email.`,
    "",
    `Questions? ${BRAND_SUPPORT_EMAIL}`
  ]
    .filter(Boolean)
    .join("\n");
  const html = buildLayout({
    preheader: `${owner} shared a partner tracking link with you`,
    eyebrow: "Partner invite",
    title: "You're invited to a partner dashboard",
    subtitle: `${owner} wants you to track results for ${title}. Accept to open Vendor in My Hub.`,
    headerTone: "violet",
    rows: [
      { label: "Event", value: title },
      { label: "Invited by", value: owner },
      { label: "Access", value: "Visits, bookings, and revenue from your link only" }
    ],
    highlights: [
      "Share your link — only activity from that link appears on your dashboard.",
      "You cannot edit the event or see other partners’ results.",
      "Accepting unlocks the Vendor tab in My Hub."
    ],
    ctaLabel: "Accept invitation",
    ctaUrl: url || dashboardUrl("/dashboard/user?host=vendor"),
    footerNote: `If you did not expect this invite, ignore this email. Need help? ${BRAND_SUPPORT_EMAIL}`
  });
  return { subject, text, html };
}

function buildWaitlistConfirmationEmail({ guestName, event, ticketLevelName, ticketsNeeded }) {
  const name = String(guestName || "there").trim() || "there";
  const title = String(event?.title || "this event").trim() || "this event";
  const tier = String(ticketLevelName || "Selected ticket").trim() || "Selected ticket";
  const quantity = Number(ticketsNeeded);
  const ticketCount = Number.isInteger(quantity) && quantity >= 1 && quantity <= 10 ? quantity : 1;
  const ticketCountLabel = `${ticketCount} ${ticketCount === 1 ? "ticket" : "tickets"}`;
  const eventUrl = event ? eventDetailUrl(event) : dashboardUrl("/events");
  const subject = `You're on the waitlist — ${title} · ${BRAND_NAME}`;
  const text = [
    `Hi ${name},`,
    "",
    `You're on the waitlist for "${title}".`,
    `Ticket interest: ${tier}`,
    `Tickets needed: ${ticketCountLabel}`,
    "",
    "This event is currently sold out. If seats open up, the organizer may reach out using this email.",
    "Joining the waitlist does not guarantee a ticket.",
    `Event page: ${eventUrl}`,
    "",
    `Questions? ${BRAND_SUPPORT_EMAIL}`
  ].join("\n");
  const html = buildLayout({
    preheader: `You're on the waitlist for ${title}`,
    eyebrow: "Waitlist confirmed",
    title: "You're on the list",
    subtitle: `${title} is sold out for now. We'll keep your request with the organizer.`,
    headerTone: "violet",
    rows: [
      { label: "Event", value: title },
      { label: "Ticket tier", value: tier },
      { label: "Tickets needed", value: ticketCountLabel },
      { label: "Status", value: "Waitlist — not a confirmed ticket" }
    ],
    highlights: [
      "You'll receive an email confirming you've joined.",
      "If tickets or seats become available, the organizer may contact you first.",
      "Joining the waitlist does not guarantee a ticket.",
      "Joining the waitlist does not reserve a seat or charge a card.",
      "If tickets become available again, watch this inbox and the event page.",
      "Your original waitlist request stays on file — submitting again with the same email will not change it."
    ],
    ctaLabel: "View event",
    ctaUrl: eventUrl,
    footerNote: `Need help? ${BRAND_SUPPORT_EMAIL}`
  });
  return { subject, text, html };
}

function buildPresaleConfirmationEmail({ guestName, event, cityLabel, ticketLevelName, ticketsNeeded }) {
  const name = String(guestName || "there").trim() || "there";
  const title = String(event?.title || "this event").trim() || "this event";
  const city = String(cityLabel || "your city").trim() || "your city";
  const tier = String(ticketLevelName || "").trim();
  const showTier = Boolean(tier) && tier !== "Any ticket";
  const quantity = Number(ticketsNeeded);
  const ticketCount = Number.isInteger(quantity) && quantity >= 1 && quantity <= 10 ? quantity : 1;
  const ticketCountLabel = `${ticketCount} ${ticketCount === 1 ? "ticket" : "tickets"}`;
  const eventUrl = event ? eventDetailUrl(event) : dashboardUrl("/events");
  const subject = `You're on the pre-sale list — ${title} · ${BRAND_NAME}`;
  const text = [
    `Hi ${name},`,
    "",
    `You're on the pre-sale interest list for "${title}".`,
    `City: ${city}`,
    ...(showTier ? [`Ticket interest: ${tier}`] : []),
    `Tickets needed: ${ticketCountLabel}`,
    "",
    "Tickets are not on sale yet. We'll keep your request with the organizer and you can watch the event page for updates.",
    `Event page: ${eventUrl}`,
    "",
    `Questions? ${BRAND_SUPPORT_EMAIL}`
  ].join("\n");
  const html = buildLayout({
    preheader: `You're on the pre-sale list for ${title}`,
    eyebrow: "Pre-sale confirmed",
    title: "You're on the list",
    subtitle: `${title} is collecting pre-sale interest. Tickets are not on sale yet.`,
    headerTone: "violet",
    rows: [
      { label: "Event", value: title },
      { label: "City", value: city },
      ...(showTier ? [{ label: "Ticket tier", value: tier }] : []),
      { label: "Tickets needed", value: ticketCountLabel },
      { label: "Status", value: "Pre-sale interest — not a confirmed ticket" }
    ],
    highlights: [
      "Joining the pre-sale list does not reserve a seat or charge a card.",
      "Your original request stays on file — submitting again with the same email will not change it."
    ],
    ctaLabel: "View event",
    ctaUrl: eventUrl,
    footerNote: `Need help? ${BRAND_SUPPORT_EMAIL}`
  });
  return { subject, text, html };
}

function buildPasswordResetEmail({ firstName, email, resetUrl }) {
  const safeFirstName = String(firstName || "there").trim() || "there";
  const subject = `Reset your ${BRAND_NAME} password`;
  const text = [
    `Hi ${safeFirstName},`,
    "",
    `We received a request to reset the password for ${email || "your account"}.`,
    "Use this link within 2 hours to choose a new password:",
    resetUrl,
    "",
    "If you did not request this, you can ignore this email — your password will stay the same.",
    "",
    `${BRAND_NAME} Team`
  ].join("\n");
  const html = buildLayout({
    preheader: `Reset your ${BRAND_NAME} password. This link expires in 2 hours.`,
    eyebrow: "Password reset",
    title: `Hi ${safeFirstName}, reset your password.`,
    subtitle: "Use the button below within 2 hours to choose a new password for My Hub.",
    headerTone: "violet",
    rows: [
      { label: "Account", value: email || "Your Book My Tickets login" },
      { label: "Link expires", value: "2 hours" }
    ],
    highlights: [
      "This link is personal — do not forward it",
      "After you save a new password, sign in on the login page",
      `Need help? ${BRAND_SUPPORT_EMAIL}`
    ],
    ctaLabel: "Reset password",
    ctaUrl: resetUrl,
    footerNote: `If you did not request a password reset, ignore this email. Questions? ${BRAND_SUPPORT_EMAIL}`
  });
  return { subject, text, html };
}

function buildGoogleSignInReminderEmail({ firstName, email }) {
  const safeFirstName = String(firstName || "there").trim() || "there";
  const loginUrl = dashboardUrl("/login");
  const subject = `How to sign in to ${BRAND_NAME}`;
  const text = [
    `Hi ${safeFirstName},`,
    "",
    `We received a password reset request for ${email || "your account"}.`,
    "This Book My Tickets account uses Google sign-in, so there is no password to reset.",
    `Open ${loginUrl} and choose Continue with Google.`,
    "",
    `${BRAND_NAME} Team`
  ].join("\n");
  const html = buildLayout({
    preheader: `This ${BRAND_NAME} account uses Google sign-in.`,
    eyebrow: "Sign in with Google",
    title: `Hi ${safeFirstName}, use Google to sign in.`,
    subtitle: "This account does not have an email password. Continue with Google on the login page.",
    headerTone: "violet",
    rows: [
      { label: "Account", value: email || "Your Book My Tickets login" },
      { label: "Sign-in", value: "Google" }
    ],
    ctaLabel: "Continue with Google",
    ctaUrl: loginUrl,
    footerNote: `If you did not request this, you can ignore this email. Questions? ${BRAND_SUPPORT_EMAIL}`
  });
  return { subject, text, html };
}

/**
 * Daily per-event digest for organizers and shared analytics viewers.
 * Hero metrics are all-time totals; yesterday is a secondary snapshot.
 */
function buildDailyOrganizerEventSummaryEmail({
  recipientName,
  dayLabel,
  timezoneLabel = "ET",
  event
}) {
  const safeName = String(recipientName || "there").trim() || "there";
  const title = String(event?.title || "your event").trim() || "your event";
  const subject = `Daily summary — ${title} · ${dayLabel}`;
  const dayBookings = Number(event?.bookings) || 0;
  const dayAttendees = Number(event?.attendees) || 0;
  const dayRevenue = Number(event?.revenue) || 0;
  const paidBookings = Number(event?.paidBookings) || 0;
  const freeBookings = Number(event?.freeBookings) || 0;
  const totalSales = Number(event?.totalSales != null ? event.totalSales : event?.revenue) || 0;
  const totalTickets = Number(event?.totalTickets != null ? event.totalTickets : event?.attendees) || 0;
  const totalBookings = Number(event?.totalBookings != null ? event.totalBookings : event?.bookings) || 0;
  const lifetimeTiers = Array.isArray(event?.lifetimeTiers)
    ? event.lifetimeTiers
    : Array.isArray(event?.tiers)
      ? event.tiers
      : [];
  const dayTiers = Array.isArray(event?.tiers) ? event.tiers : [];
  const accessLabel = String(event?.accessLabel || "Event").trim() || "Event";

  const textLines = [
    `Hi ${safeName},`,
    "",
    `Your ${BRAND_NAME} daily summary for ${title} — ${dayLabel} (${timezoneLabel}).`,
    `Access: ${accessLabel}`,
    "",
    "All-time totals",
    `Total sales: ${formatUsd(totalSales)}`,
    `Tickets sold: ${totalTickets}`,
    `Bookings: ${totalBookings}`,
    ""
  ];
  lifetimeTiers.forEach((tier) => {
    textLines.push(`- ${tier.name}: ${tier.tickets || 0} tickets · ${formatUsd(tier.revenue || 0)}`);
  });
  textLines.push("");
  textLines.push(`Yesterday (${dayLabel})`);
  textLines.push(`Bookings: ${dayBookings} · Guests: ${dayAttendees} · Revenue: ${formatUsd(dayRevenue)}`);
  textLines.push(`Paid ${paidBookings} · Complimentary ${freeBookings}`);
  dayTiers.forEach((tier) => {
    textLines.push(`- ${tier.name}: ${tier.tickets || 0} tickets · ${formatUsd(tier.revenue || 0)}`);
  });
  textLines.push("");
  textLines.push(`Open your dashboard: ${dashboardUrl("/dashboard/organizer")}`);
  textLines.push("");
  textLines.push(`${BRAND_NAME} Team`);

  const lifetimeTiersHtml = lifetimeTiers.length
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:12px;">
        <tr>
          <td colspan="2" style="padding:0 0 6px;font-size:10px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#64748b;">
            Sales by ticket tier
          </td>
        </tr>
        ${lifetimeTiers
          .map(
            (tier) => `<tr>
              <td style="padding:8px 0;font-size:13px;color:#334155;border-top:1px solid #e2e8f0;">
                <strong style="color:#0f172a;">${escapeHtml(tier.name)}</strong>
                <span style="color:#64748b;"> · ${Number(tier.tickets) || 0} ticket${Number(tier.tickets) === 1 ? "" : "s"}</span>
              </td>
              <td style="padding:8px 0;font-size:13px;font-weight:800;color:#0f172a;text-align:right;border-top:1px solid #e2e8f0;white-space:nowrap;">
                ${escapeHtml(formatUsd(tier.revenue || 0))}
              </td>
            </tr>`
          )
          .join("")}
      </table>`
    : "";

  const eventHtml = `<div style="margin:0 0 14px;border:1px solid #cbd5e1;border-radius:18px;background:linear-gradient(180deg,#ffffff 0%,#f8fafc 100%);overflow:hidden;">
      <div style="padding:16px 16px 14px;background:linear-gradient(135deg,#0f172a 0%,#1e293b 55%,#0f766e 140%);">
        <div style="font-size:10px;font-weight:800;letter-spacing:0.1em;text-transform:uppercase;color:#94a3b8;">${escapeHtml(accessLabel)}</div>
        <div style="margin-top:6px;font-size:18px;font-weight:800;color:#ffffff;line-height:1.3;">${escapeHtml(title)}</div>
        <div style="margin-top:4px;font-size:12px;color:#cbd5e1;">All-time sales performance</div>
      </div>
      <div style="padding:14px 14px 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          <tr>
            <td style="width:50%;padding:0 6px 0 0;vertical-align:top;">
              <div style="border:1px solid #a7f3d0;border-radius:14px;background:linear-gradient(180deg,#ecfdf5 0%,#ffffff 100%);padding:14px 12px;text-align:center;">
                <div style="font-size:10px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#047857;">Total sales</div>
                <div style="margin-top:8px;font-size:22px;font-weight:800;color:#064e3b;line-height:1.1;">${escapeHtml(formatUsd(totalSales))}</div>
              </div>
            </td>
            <td style="width:50%;padding:0 0 0 6px;vertical-align:top;">
              <div style="border:1px solid #bae6fd;border-radius:14px;background:linear-gradient(180deg,#f0f9ff 0%,#ffffff 100%);padding:14px 12px;text-align:center;">
                <div style="font-size:10px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#0369a1;">Tickets sold</div>
                <div style="margin-top:8px;font-size:22px;font-weight:800;color:#0c4a6e;line-height:1.1;">${totalTickets}</div>
              </div>
            </td>
          </tr>
        </table>
        <p style="margin:10px 0 0;font-size:12px;color:#64748b;text-align:center;">
          ${totalBookings} booking${totalBookings === 1 ? "" : "s"} overall
        </p>
        ${lifetimeTiersHtml}
        <div style="margin-top:14px;border-top:1px dashed #cbd5e1;padding-top:12px;">
          <div style="font-size:10px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#64748b;">
            Yesterday · ${escapeHtml(String(dayLabel || ""))} (${escapeHtml(String(timezoneLabel || "ET"))})
          </div>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:8px;">
            <tr>
              <td style="width:33%;padding:0 4px 0 0;vertical-align:top;">
                <div style="border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;padding:10px;">
                  <div style="font-size:10px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;">Bookings</div>
                  <div style="margin-top:4px;font-size:16px;font-weight:800;color:#0f172a;">${dayBookings}</div>
                </div>
              </td>
              <td style="width:33%;padding:0 4px;vertical-align:top;">
                <div style="border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;padding:10px;">
                  <div style="font-size:10px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;">Guests</div>
                  <div style="margin-top:4px;font-size:16px;font-weight:800;color:#0f172a;">${dayAttendees}</div>
                </div>
              </td>
              <td style="width:33%;padding:0 0 0 4px;vertical-align:top;">
                <div style="border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;padding:10px;">
                  <div style="font-size:10px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;">Revenue</div>
                  <div style="margin-top:4px;font-size:14px;font-weight:800;color:#0f172a;">${escapeHtml(formatUsd(dayRevenue))}</div>
                </div>
              </td>
            </tr>
          </table>
          <p style="margin:8px 0 0;font-size:11px;color:#64748b;">
            Paid ${paidBookings} · Complimentary ${freeBookings}
            ${
              dayBookings
                ? ""
                : " · No new bookings yesterday"
            }
          </p>
        </div>
      </div>
    </div>`;

  const html = buildLayout({
    preheader: `${title}: ${formatUsd(totalSales)} total sales · ${totalTickets} tickets.`,
    eyebrow: "Daily summary",
    title: "Event sales snapshot",
    subtitle: `Hi ${safeName}, here are total sales and tickets for ${title}, plus yesterday’s activity — ${dayLabel} (${timezoneLabel}).`,
    headerTone: "emerald",
    highlights: [
      `${formatUsd(totalSales)} total sales`,
      `${totalTickets} ticket${totalTickets === 1 ? "" : "s"} sold`,
      `${dayBookings} booking${dayBookings === 1 ? "" : "s"} yesterday`
    ],
    rows: [
      { label: "Day", value: `${dayLabel} (${timezoneLabel})` },
      { label: "Event", value: title },
      { label: "Access", value: accessLabel }
    ],
    extraHtml: eventHtml,
    ctaLabel: "Open organizer dashboard",
    ctaUrl: dashboardUrl("/dashboard/organizer"),
    footerNote: `You're receiving this daily digest because you host this event or accepted shared analytics on ${BRAND_NAME}. Questions? ${BRAND_SUPPORT_EMAIL}`
  });

  return { subject, text: textLines.join("\n"), html };
}

/** @deprecated Prefer buildDailyOrganizerEventSummaryEmail */
function buildWeeklyOrganizerSummaryEmail(params) {
  const events = Array.isArray(params?.events) ? params.events : [];
  const event = events[0] || {
    title: "your events",
    accessLabel: "Events",
    bookings: Number(params?.totals?.bookings) || 0,
    attendees: Number(params?.totals?.attendees) || 0,
    revenue: Number(params?.totals?.revenue) || 0,
    paidBookings: 0,
    freeBookings: 0,
    tiers: []
  };
  return buildDailyOrganizerEventSummaryEmail({
    recipientName: params.recipientName,
    dayLabel: params.weekLabel || params.dayLabel,
    timezoneLabel: params.timezoneLabel,
    event
  });
}

module.exports = {
  buildWelcomeEmail,
  buildPasswordResetEmail,
  buildGoogleSignInReminderEmail,
  buildApprovalEmail,
  buildBookingConfirmationEmail,
  buildOrganizerBookingNotificationEmail,
  buildContactAdminEmail,
  buildPlatformTicketRequestAdminEmail,
  buildPlatformTicketRequestUserEmail,
  buildAnalyticsShareInviteEmail,
  buildVendorShareInviteEmail,
  buildWaitlistConfirmationEmail,
  buildPresaleConfirmationEmail,
  buildDailyOrganizerEventSummaryEmail,
  buildWeeklyOrganizerSummaryEmail,
  ticketBlocksFromCart,
  formatUsd,
  formatDateUs
};
