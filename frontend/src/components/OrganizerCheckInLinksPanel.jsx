import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Link2, RefreshCw, Trash2 } from "lucide-react";
import {
  activateEventCheckInLink,
  createEventCheckInLink,
  deleteEventCheckInLink,
  fetchEventCheckInLinks,
  revokeEventCheckInLink
} from "../services/checkInLinkService";
import { formatDateUS } from "../utils/format";

function shareUrlForToken(token) {
  const raw = String(token || "").trim();
  if (!raw) {
    return "";
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/check-in/link/${encodeURIComponent(raw)}`;
  }
  return `/check-in/link/${encodeURIComponent(raw)}`;
}

function formatWhen(value) {
  if (!value) {
    return "—";
  }
  try {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) {
      return "—";
    }
    return `${formatDateUS(d.toISOString().slice(0, 10))} · ${d.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit"
    })}`;
  } catch {
    return "—";
  }
}

export default function OrganizerCheckInLinksPanel({ eventId }) {
  const [label, setLabel] = useState("");
  const [links, setLinks] = useState([]);
  const [quota, setQuota] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [freshUrl, setFreshUrl] = useState("");
  const [copiedId, setCopiedId] = useState("");

  const loadLinks = useCallback(async () => {
    if (!eventId) {
      setLinks([]);
      setQuota(null);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await fetchEventCheckInLinks(eventId);
      setLinks(Array.isArray(res?.data) ? res.data : []);
      setQuota(res?.meta?.quota || null);
    } catch (err) {
      setLinks([]);
      setQuota(null);
      setError(err?.response?.data?.message || "Could not load check-in links.");
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    setFreshUrl("");
    setMessage("");
    setError("");
    void loadLinks();
  }, [loadLinks]);

  const onCreate = async (e) => {
    e.preventDefault();
    if (!eventId) {
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const res = await createEventCheckInLink(eventId, { label });
      const url =
        shareUrlForToken(res?.data?.link?.token) || String(res?.data?.link?.url || "");
      setFreshUrl(url);
      setMessage(res?.message || "Check-in link created.");
      setLabel("");
      await loadLinks();
    } catch (err) {
      setError(err?.response?.data?.message || "Could not create check-in link.");
    } finally {
      setSaving(false);
    }
  };

  const copyText = async (text, id) => {
    const value = String(text || "");
    if (!value) {
      setError("Nothing to copy.");
      return;
    }
    setError("");
    try {
      if (navigator.clipboard?.writeText && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
      } else {
        throw new Error("clipboard-api-unavailable");
      }
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(""), 1800);
    } catch {
      // Mobile HTTP / non-secure contexts often block clipboard.writeText.
      try {
        const area = document.createElement("textarea");
        area.value = value;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.top = "0";
        area.style.left = "0";
        area.style.width = "1px";
        area.style.height = "1px";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.focus();
        area.select();
        area.setSelectionRange(0, value.length);
        const ok = document.execCommand("copy");
        document.body.removeChild(area);
        if (!ok) {
          throw new Error("execCommand failed");
        }
        setCopiedId(id);
        window.setTimeout(() => setCopiedId(""), 1800);
      } catch {
        setError("Could not copy. Select the link and copy manually.");
      }
    }
  };

  const onRevoke = async (linkId) => {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const res = await revokeEventCheckInLink(eventId, linkId);
      setMessage(res?.message || "Link revoked.");
      setFreshUrl("");
      await loadLinks();
    } catch (err) {
      setError(err?.response?.data?.message || "Could not revoke link.");
    } finally {
      setSaving(false);
    }
  };

  const onActivate = async (linkId) => {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const res = await activateEventCheckInLink(eventId, linkId);
      setMessage(res?.message || "Link activated.");
      await loadLinks();
    } catch (err) {
      setError(err?.response?.data?.message || "Could not activate link.");
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (linkId) => {
    if (!window.confirm("Delete this revoked link? It will leave the list, but still count toward this event’s link limit.")) {
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const res = await deleteEventCheckInLink(eventId, linkId);
      setMessage(res?.message || "Link deleted.");
      setFreshUrl("");
      if (res?.data?.quota) {
        setQuota(res.data.quota);
      }
      await loadLinks();
    } catch (err) {
      setError(err?.response?.data?.message || "Could not delete link.");
    } finally {
      setSaving(false);
    }
  };

  if (!eventId) {
    return null;
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-soft ring-1 ring-slate-900/[0.03]">
      <div className="border-b border-slate-100 px-4 py-4 sm:px-5">
        <h3 className="text-base font-bold tracking-tight text-slate-900">Door staff check-in links</h3>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
          Generate a link so co-workers can check in guests for this event without an organizer login.
          Revoke anytime; activate again to restore the same link. Deleted revoked links leave the list
          but still count toward the event limit.
        </p>
        {quota ? (
          <p className="mt-2 text-xs font-semibold text-slate-500">
            Link slots used: {quota.used}/{quota.max}
            {Number(quota.remaining) === 0 ? " · Limit reached" : ""}
          </p>
        ) : null}
      </div>

      <div className="space-y-4 p-4 sm:p-5">
        <form onSubmit={onCreate} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="block min-w-0 flex-1 text-sm font-semibold text-slate-800">
            Label (optional)
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={120}
              placeholder="e.g. Gate A · evening shift"
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100"
            />
          </label>
          <button
            type="submit"
            disabled={saving || (quota && Number(quota.remaining) === 0)}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            <Link2 className="h-4 w-4" aria-hidden />
            {saving ? "Working…" : "Generate link"}
          </button>
        </form>

        {freshUrl ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">New link ready</p>
            <p className="mt-1 break-all text-sm font-medium text-emerald-950">{freshUrl}</p>
            <button
              type="button"
              onClick={() => void copyText(freshUrl, "fresh")}
              className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-emerald-900 ring-1 ring-emerald-200"
            >
              {copiedId === "fresh" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedId === "fresh" ? "Copied" : "Copy link"}
            </button>
          </div>
        ) : null}

        {error ? (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>
        ) : null}
        {message ? (
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">{message}</p>
        ) : null}

        {loading ? (
          <p className="text-sm text-slate-500">Loading links…</p>
        ) : links.length === 0 ? (
          <p className="text-sm text-slate-500">No check-in links yet for this event.</p>
        ) : (
          <ul className="space-y-3">
            {links.map((link) => {
              const active = Boolean(link.is_active);
              return (
                <li
                  key={link.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-3 sm:px-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900">{link.label || "Door staff"}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Created {formatWhen(link.created_at)}
                        {link.last_used_at ? ` · Last used ${formatWhen(link.last_used_at)}` : ""}
                      </p>
                    </div>
                    <span
                      className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${
                        active
                          ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
                          : "bg-slate-100 text-slate-600 ring-slate-200"
                      }`}
                    >
                      {active ? "Active" : "Revoked"}
                    </span>
                  </div>

                  {active && (link.token || link.url) ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <p
                        className="min-w-0 flex-1 truncate text-xs text-slate-600"
                        title={shareUrlForToken(link.token) || link.url}
                      >
                        {shareUrlForToken(link.token) || link.url}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(shareUrlForToken(link.token) || link.url, String(link.id))
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 ring-1 ring-slate-200"
                      >
                        {copiedId === String(link.id) ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        Copy
                      </button>
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">
                      Link is revoked and will not work until activated again.
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap gap-2">
                    {active ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void onRevoke(link.id)}
                        className="inline-flex min-h-9 items-center rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                      >
                        Revoke
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void onActivate(link.id)}
                          className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                          Activate
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void onDelete(link.id)}
                          className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
