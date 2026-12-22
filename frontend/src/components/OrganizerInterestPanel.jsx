import { useState } from "react";
import OrganizerWaitlistPanel from "./OrganizerWaitlistPanel";
import OrganizerPresalePanel from "./OrganizerPresalePanel";

export default function OrganizerInterestPanel({ events = [] }) {
  const [tab, setTab] = useState("waitlist");

  return (
    <div className="space-y-4">
      <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-soft sm:p-5">
        <h2 className="text-lg font-bold text-slate-900">Interest</h2>
        <p className="mt-1 text-sm text-slate-600">
          Waitlist and pre-sale requests stay separate, and both remain here after you reopen ticket sales.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-full bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setTab("waitlist")}
            className={`rounded-full px-3 py-2 text-sm font-semibold ${
              tab === "waitlist" ? "bg-slate-900 text-white" : "text-slate-600"
            }`}
          >
            Waitlist
          </button>
          <button
            type="button"
            onClick={() => setTab("presale")}
            className={`rounded-full px-3 py-2 text-sm font-semibold ${
              tab === "presale" ? "bg-slate-900 text-white" : "text-slate-600"
            }`}
          >
            Pre-sale
          </button>
        </div>
      </div>
      {tab === "waitlist" ? (
        <OrganizerWaitlistPanel events={events} />
      ) : (
        <OrganizerPresalePanel events={events} />
      )}
    </div>
  );
}
