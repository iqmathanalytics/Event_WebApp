export function isEventPreSale(event) {
  return (
    event?.pre_sale === true ||
    event?.pre_sale === 1 ||
    String(event?.pre_sale || "") === "1"
  );
}

export function eventVenueLabel(event) {
  const venue = String(event?.venue_name || event?.venue || "").trim();
  if (venue) {
    return venue;
  }
  return isEventPreSale(event) ? "Venue to be announced" : "Venue to be announced";
}

export function eventHasAnnouncedVenue(event) {
  return Boolean(String(event?.venue_name || event?.venue || "").trim());
}

export function preSaleCityLabels(event) {
  const cities = Array.isArray(event?.pre_sale_cities) ? event.pre_sale_cities : [];
  return cities
    .map((city) => String(city?.label || city?.name || "").trim())
    .filter(Boolean);
}

export function preSaleCitySummary(event) {
  const labels = preSaleCityLabels(event);
  if (!labels.length) {
    return String(event?.city_name || "").trim();
  }
  if (labels.length === 1) {
    return labels[0];
  }
  return `${labels[0]} + ${labels.length - 1} more`;
}
