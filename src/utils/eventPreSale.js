function toBool(raw, defaultValue = false) {
  if (raw === undefined || raw === null) {
    return defaultValue;
  }
  if (typeof raw === "boolean") {
    return raw;
  }
  return Number(raw) !== 0 && String(raw) !== "0" && String(raw).toLowerCase() !== "false";
}

function parsePreSaleCityIds(raw) {
  if (raw == null || raw === "") {
    return [];
  }
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch (_err) {
      parsed = String(raw)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
    }
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const ids = [];
  const seen = new Set();
  for (const item of parsed) {
    const id = Number(item?.id ?? item);
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) {
      continue;
    }
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function isEventPreSale(event) {
  return toBool(event?.pre_sale, false);
}

function eventHasVenue(event) {
  return Boolean(String(event?.venue_name || event?.venue || "").trim());
}

const CITY_FILTER_SQL = `(
  e.home_featured = 1
  OR e.city_id = ?
  OR (
    IFNULL(e.pre_sale, 0) = 1
    AND JSON_CONTAINS(COALESCE(e.pre_sale_city_ids, JSON_ARRAY()), CAST(? AS JSON), '$')
  )
)`;

module.exports = {
  toBool,
  parsePreSaleCityIds,
  isEventPreSale,
  eventHasVenue,
  CITY_FILTER_SQL
};
