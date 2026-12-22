import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchEventPresale } from "../services/presaleService";
import { formatDateUS } from "../utils/format";
import { isEventPreSale } from "../utils/eventPreSale";

export default function OrganizerPresalePanel({ events = [] }) {
  const platformEvents = useMemo(
    () => (Array.isArray(events) ? events.filter((e) => e?.id) : []),
    [events]
  );
  const [eventId, setEventId] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!eventId && platformEvents.length) {
      setEventId(String(platformEvents[0].id));
    }
  }, [eventId, platformEvents]);

  const load = useCallback(async () => {
    if (!eventId) {
      setData(null);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await fetchEventPresale(eventId);
      setData(res?.data || null);
    } catch (err) {
      setData(null);
      setError(err?.response?.data?.message || "Could not load the pre-sale list.");
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = platformEvents.find((e) => String(e.id) === String(eventId));
  const entries = Array.isArray(data?.entries) ? data.entries : [];

  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-soft sm:p-5">
      <h3 className="text-base font-bold text-slate-900">Pre-sale</h3>
      <p className="mt-1 text-sm text-slate-600">
        People who asked to hear when tickets go on sale. Entries stay here even if you turn pre-sale
        off and checkout opens.
      </p>

      {platformEvents.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">Create an event to start collecting pre-sale interest.</p>
      ) : (
        <label className="mt-4 block text-xs font-semibold text-slate-700">
          Event
          <select
            value={eventId}
            onChange={(e) => setEventId(e.target.value)}
            className="mt-1 w-full max-w-md rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal"
          >
            {platformEvents.map((event) => (
              <option key={event.id} value={event.id}>
                {event.title || `Event #${event.id}`}
                {isEventPreSale(event) ? " · Pre-sale" : ""}
              </option>
            ))}
          </select>
        </label>
      )}

      {selected ? (
        <p className="mt-2 text-xs text-slate-500">
          {isEventPreSale(selected)
            ? "This event is currently on pre-sale — the public page shows the interest form."
            : "Pre-sale is off — the public page is back to normal checkout. Saved pre-sale entries remain below."}
        </p>
      ) : null}

      {error ? <p className="mt-3 text-sm font-medium text-rose-700">{error}</p> : null}
      {loading ? <p className="mt-4 text-sm text-slate-500">Loading pre-sale list…</p> : null}

      {!loading && eventId ? (
        <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-2.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {entries.length} {entries.length === 1 ? "request" : "requests"}
            </p>
          </div>
          {entries.length === 0 ? (
            <p className="px-4 py-6 text-sm text-slate-500">No pre-sale entries for this event yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {entries.map((row) => (
                <li key={row.id} className="px-4 py-3">
                  <p className="text-sm font-semibold text-slate-900">{row.name}</p>
                  <p className="text-xs text-slate-600">
                    {row.email} · {row.city_name || "City"}
                    {row.ticket_level_name && row.ticket_level_id !== "not-specified"
                      ? ` · ${row.ticket_level_name}`
                      : ""}
                    {" · "}
                    {Number(row.tickets_needed) || 1}{" "}
                    {(Number(row.tickets_needed) || 1) === 1 ? "ticket" : "tickets"} needed
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Joined {row.created_at ? formatDateUS(String(row.created_at).slice(0, 10)) : "—"}
                    {row.email_sent ? " · confirmation emailed" : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
