/**
 * Enrich Stripe unified_payments.csv with booking ref + customer details from DB.
 *
 *   node scripts/enrich-unified-payments-csv.js [input.csv] [output.csv]
 */
require("dotenv").config({ path: require("path").resolve(__dirname, "..", ".env") });

// Use production TiDB when PRODUCTION_DB_* is configured (live bookings / Stripe PIs).
if (process.env.PRODUCTION_DB_HOST) {
  process.env.DB_HOST = process.env.PRODUCTION_DB_HOST;
  process.env.DB_PORT = process.env.PRODUCTION_DB_PORT || process.env.DB_PORT;
  process.env.DB_USER = process.env.PRODUCTION_DB_USER || process.env.DB_USER;
  process.env.DB_PASSWORD = process.env.PRODUCTION_DB_PASSWORD || process.env.DB_PASSWORD;
  process.env.DB_NAME = process.env.PRODUCTION_DB_NAME || process.env.DB_NAME;
  process.env.DB_SSL = process.env.PRODUCTION_DB_SSL || process.env.DB_SSL;
}

const fs = require("fs");
const path = require("path");
const { pool } = require("../src/config/db");

function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = "";
  let i = 0;
  let inQ = false;
  const src = String(text || "").replace(/^\uFEFF/, "");
  while (i < src.length) {
    const c = src[i];
    if (inQ) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQ = false;
        i += 1;
        continue;
      }
      field += c;
      i += 1;
      continue;
    }
    if (c === '"') {
      inQ = true;
      i += 1;
      continue;
    }
    if (c === ",") {
      row.push(field);
      field = "";
      i += 1;
      continue;
    }
    if (c === "\n" || (c === "\r" && src[i + 1] === "\n")) {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (c === "\r") {
        i += 1;
      }
      i += 1;
      continue;
    }
    if (c === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += 1;
      continue;
    }
    field += c;
    i += 1;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function csvEscape(value) {
  const s = value == null ? "" : String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function loadBookingsByPaymentIntent(paymentIntentIds) {
  const map = new Map();
  const ids = [...new Set(paymentIntentIds.map((id) => String(id || "").trim()).filter(Boolean))];
  const chunkSize = 200;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => "?").join(",");
    const [rows] = await pool.query(
      `SELECT id, event_id, name, email, phone, attendee_count, total_amount,
              payment_status, stripe_payment_intent_id, stripe_charge_id, created_at, paid_at
       FROM event_bookings
       WHERE stripe_payment_intent_id IN (${placeholders})`,
      chunk
    );
    for (const row of rows || []) {
      map.set(String(row.stripe_payment_intent_id), row);
    }
  }

  // Fallback: match by charge id when PI is missing on booking (rare).
  const chargeIds = [];
  return { byPi: map, chargeIds };
}

async function loadBookingsByChargeId(chargeIds) {
  const map = new Map();
  const ids = [...new Set(chargeIds.map((id) => String(id || "").trim()).filter(Boolean))];
  const chunkSize = 200;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => "?").join(",");
    try {
      const [rows] = await pool.query(
        `SELECT id, event_id, name, email, phone, attendee_count, total_amount,
                payment_status, stripe_payment_intent_id, stripe_charge_id, created_at, paid_at
         FROM event_bookings
         WHERE stripe_charge_id IN (${placeholders})`,
        chunk
      );
      for (const row of rows || []) {
        if (row.stripe_charge_id) {
          map.set(String(row.stripe_charge_id), row);
        }
      }
    } catch (err) {
      if (err?.code !== "ER_BAD_FIELD_ERROR") {
        throw err;
      }
    }
  }
  return map;
}

async function loadCheckoutPayloadByPaymentIntent(paymentIntentIds) {
  const map = new Map();
  const ids = [...new Set(paymentIntentIds.map((id) => String(id || "").trim()).filter(Boolean))];
  const chunkSize = 200;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => "?").join(",");
    try {
      const [rows] = await pool.query(
        `SELECT stripe_payment_intent_id, booking_id, payload_json, status, amount_cents
         FROM event_checkout_payments
         WHERE stripe_payment_intent_id IN (${placeholders})`,
        chunk
      );
      for (const row of rows || []) {
        let payload = null;
        try {
          payload = typeof row.payload_json === "string" ? JSON.parse(row.payload_json) : row.payload_json;
        } catch (_err) {
          payload = null;
        }
        map.set(String(row.stripe_payment_intent_id), {
          booking_id: row.booking_id,
          status: row.status,
          amount_cents: row.amount_cents,
          payload
        });
      }
    } catch (err) {
      if (err?.code !== "ER_NO_SUCH_TABLE" && err?.code !== "ER_BAD_FIELD_ERROR") {
        throw err;
      }
    }
  }
  return map;
}

async function main() {
  const root = path.resolve(__dirname, "..");
  const inputPath = path.resolve(root, process.argv[2] || "unified_payments.csv");
  const outputPath = path.resolve(
    root,
    process.argv[3] || "unified_payments_enriched.csv"
  );

  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input CSV not found: ${inputPath}`);
  }

  const raw = fs.readFileSync(inputPath, "utf8");
  const rows = parseCSV(raw);
  if (!rows.length) {
    throw new Error("CSV is empty");
  }

  const header = rows[0].map((h) => String(h || "").trim());
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  const get = (row, key) => {
    const i = idx[key];
    return i == null ? "" : String(row[i] ?? "").trim();
  };

  const dataRows = rows.slice(1).filter((r) => r.some((c) => String(c || "").trim()));
  const piIds = dataRows.map((r) => get(r, "PaymentIntent ID")).filter(Boolean);
  const chargeIds = dataRows.map((r) => get(r, "id")).filter(Boolean);

  const { byPi } = await loadBookingsByPaymentIntent(piIds);
  const byCharge = await loadBookingsByChargeId(chargeIds);
  const byCheckout = await loadCheckoutPayloadByPaymentIntent(piIds);

  // Prefetch bookings referenced only via checkout.booking_id
  const missingBookingIds = [];
  for (const checkout of byCheckout.values()) {
    if (checkout?.booking_id && ![...byPi.values()].some((b) => Number(b.id) === Number(checkout.booking_id))) {
      missingBookingIds.push(checkout.booking_id);
    }
  }
  const byBookingId = new Map();
  const uniqueBookingIds = [...new Set(missingBookingIds.map((id) => Number(id)).filter(Boolean))];
  const chunkSize = 200;
  for (let i = 0; i < uniqueBookingIds.length; i += chunkSize) {
    const chunk = uniqueBookingIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => "?").join(",");
    const [rows] = await pool.query(
      `SELECT id, event_id, name, email, phone, attendee_count, total_amount,
              payment_status, stripe_payment_intent_id, stripe_charge_id, created_at, paid_at
       FROM event_bookings
       WHERE id IN (${placeholders})`,
      chunk
    );
    for (const row of rows || []) {
      byBookingId.set(Number(row.id), row);
    }
  }

  const extraHeaders = [
    "Mapped Booking Ref",
    "Mapped Event ID",
    "Mapped Customer Name",
    "Mapped Customer Email",
    "Mapped Customer Phone",
    "Mapped Attendee Count",
    "Mapped Booking Total",
    "Mapped Payment Status",
    "Mapped Match Source",
    "Enriched Description"
  ];

  const outLines = [[...header, ...extraHeaders].map(csvEscape).join(",")];
  let matched = 0;
  let unmatchedPaid = 0;

  for (const row of dataRows) {
    const pi = get(row, "PaymentIntent ID");
    const chargeId = get(row, "id");
    const status = get(row, "Status");
    const eventMeta = get(row, "event_id (metadata)");
    const attendeeMeta = get(row, "attendee_count (metadata)");

    let booking = (pi && byPi.get(pi)) || (chargeId && byCharge.get(chargeId)) || null;
    let matchSource = booking
      ? byPi.get(pi)
        ? "booking.payment_intent"
        : "booking.charge_id"
      : "";

    const checkout = pi ? byCheckout.get(pi) : null;
    if (!booking && checkout?.booking_id && byBookingId.has(Number(checkout.booking_id))) {
      booking = byBookingId.get(Number(checkout.booking_id));
      matchSource = "checkout.booking_id";
    }

    const payload = checkout?.payload || null;
    const mappedName = booking?.name || payload?.name || payload?.pricing_snapshot?.userName || "";
    const mappedEmail =
      booking?.email || payload?.email || payload?.pricing_snapshot?.userEmail || "";
    const mappedPhone =
      booking?.phone || payload?.phone || payload?.pricing_snapshot?.userPhone || "";
    const mappedBookingId = booking?.id || checkout?.booking_id || "";
    const mappedEventId = booking?.event_id || eventMeta || payload?.event_id || "";
    const mappedAttendees =
      booking?.attendee_count ??
      payload?.attendee_count ??
      payload?.pricing_snapshot?.attendeeCount ??
      attendeeMeta ??
      "";
    const mappedTotal =
      booking?.total_amount != null
        ? booking.total_amount
        : payload?.pricing_snapshot?.totalAmount != null
          ? payload.pricing_snapshot.totalAmount
          : "";
    const mappedPayStatus = booking?.payment_status || checkout?.status || "";

    if (!matchSource && (mappedName || mappedEmail || mappedPhone || mappedBookingId)) {
      matchSource = checkout ? "checkout.payload" : "metadata_only";
    }

    if (mappedBookingId || mappedEmail || mappedName) {
      matched += 1;
    } else if (status === "Paid") {
      unmatchedPaid += 1;
    }

    const enrichedDescription =
      mappedEventId && mappedBookingId
        ? `Event #${mappedEventId} - Booking ref #${mappedBookingId}`
        : mappedEventId
          ? `Event #${mappedEventId} - booking pending`
          : get(row, "Description");

    // Fill empty Customer Email / Description columns in-place when we have mapped values.
    const outRow = [...row];
    while (outRow.length < header.length) {
      outRow.push("");
    }
    const emailCol = idx["Customer Email"];
    const phoneCol = idx["Customer Phone"];
    const custDescCol = idx["Customer Description"];
    const descCol = idx.Description;
    if (emailCol != null && !String(outRow[emailCol] || "").trim() && mappedEmail) {
      outRow[emailCol] = mappedEmail;
    }
    if (phoneCol != null && !String(outRow[phoneCol] || "").trim() && mappedPhone) {
      outRow[phoneCol] = mappedPhone;
    }
    if (custDescCol != null && !String(outRow[custDescCol] || "").trim() && mappedName) {
      outRow[custDescCol] = mappedName;
    }
    if (descCol != null && mappedBookingId) {
      outRow[descCol] = enrichedDescription;
    }

    const extras = [
      mappedBookingId,
      mappedEventId,
      mappedName,
      mappedEmail,
      mappedPhone,
      mappedAttendees,
      mappedTotal,
      mappedPayStatus,
      matchSource,
      enrichedDescription
    ];

    outLines.push([...outRow.map(csvEscape), ...extras.map(csvEscape)].join(","));
  }

  // BOM helps Excel on Windows detect UTF-8.
  fs.writeFileSync(outputPath, `\uFEFF${outLines.join("\n")}\n`, "utf8");
  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify(
      {
        input: inputPath,
        output: outputPath,
        rows: dataRows.length,
        rowsWithMappedCustomerOrBooking: matched,
        paidWithoutMatch: unmatchedPaid,
        bookingsMatchedByPi: byPi.size
      },
      null,
      2
    )
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => {
    pool.end?.().catch(() => {});
  });
