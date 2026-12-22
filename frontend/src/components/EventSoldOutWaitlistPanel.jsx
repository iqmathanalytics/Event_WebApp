import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { CheckCircle2, Mail, BellRing, HeartHandshake } from "lucide-react";
import { joinEventWaitlist } from "../services/waitlistService";
import { getCheckoutTicketLevels } from "../utils/eventTicketLevels";
import { formatCurrency } from "../utils/format";

const TICKET_COUNTS = Array.from({ length: 10 }, (_, index) => index + 1);

const WAITLIST_NOTES = [
  { icon: Mail, text: "Submit your email address." },
  { icon: CheckCircle2, text: "You'll receive an email confirming you've joined." },
  {
    icon: BellRing,
    text: "If tickets or seats become available, the organizer may contact you first."
  },
  { icon: HeartHandshake, text: "Joining the waitlist does not guarantee a ticket." }
];

function waitlistTiers(event) {
  const levels = getCheckoutTicketLevels(event);
  if (levels.length) {
    return levels;
  }
  const price = Number(event?.price);
  return [
    {
      id: "general-admission",
      name: "General Admission",
      price: Number.isFinite(price) && price >= 0 ? price : 0
    }
  ];
}

export default function EventSoldOutWaitlistPanel({ event }) {
  const reduceMotion = useReducedMotion();
  const tiers = useMemo(() => waitlistTiers(event), [event]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [ticketLevelId, setTicketLevelId] = useState(tiers[0]?.id || "");
  const [ticketsNeeded, setTicketsNeeded] = useState("1");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(null);

  const onSubmit = async (e) => {
    e.preventDefault();
    setError("");
    const trimmedName = String(name || "").trim();
    const trimmedEmail = String(email || "").trim();
    const quantity = Number(ticketsNeeded);
    if (trimmedName.length < 2) {
      setError("Enter your name.");
      return;
    }
    if (!trimmedEmail) {
      setError("Enter your email.");
      return;
    }
    if (!ticketLevelId) {
      setError("Choose a ticket tier.");
      return;
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      setError("Choose between 1 and 10 tickets.");
      return;
    }
    try {
      setSaving(true);
      const res = await joinEventWaitlist(event.id, {
        name: trimmedName,
        email: trimmedEmail,
        ticket_level_id: ticketLevelId,
        tickets_needed: quantity
      });
      setDone({
        name: trimmedName,
        ticketName: res?.data?.ticket_level_name || tiers.find((t) => t.id === ticketLevelId)?.name,
        ticketsNeeded: Number(res?.data?.tickets_needed) || quantity,
        emailSent: Boolean(res?.data?.email_sent),
        message: res?.message
      });
    } catch (err) {
      setError(err?.response?.data?.message || "Could not join the waitlist. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_6px_20px_rgba(0,0,0,0.08)] ring-1 ring-slate-900/[0.04]">
      <div className="p-5 max-lg:pb-[calc(8.5rem+env(safe-area-inset-bottom))] lg:p-6">
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-b from-rose-50 via-white to-rose-50/40 px-3 pb-5 pt-3 text-center sm:px-5">
          <div
            className="pointer-events-none absolute inset-0 opacity-[0.4]"
            style={{
              backgroundImage:
                "radial-gradient(circle at 18% 18%, rgba(254,70,70,0.16), transparent 42%), radial-gradient(circle at 84% 12%, rgba(71,60,76,0.06), transparent 36%)"
            }}
            aria-hidden
          />
          <motion.div
            className="relative mx-auto mb-3 h-36 w-36 sm:h-40 sm:w-40"
            style={{ transformOrigin: "50% 7%" }}
            initial={reduceMotion ? false : { opacity: 0, rotate: -8, scale: 0.92 }}
            animate={
              reduceMotion
                ? { opacity: 1, rotate: 0, scale: 1 }
                : {
                    opacity: 1,
                    scale: 1,
                    rotate: [0, 4.5, -3.5, 2.2, -1.2, 0]
                  }
            }
            transition={
              reduceMotion
                ? { duration: 0.2 }
                : {
                    opacity: { duration: 0.45 },
                    scale: { duration: 0.45 },
                    rotate: {
                      duration: 3.4,
                      repeat: Infinity,
                      repeatDelay: 0.8,
                      ease: "easeInOut"
                    }
                  }
            }
          >
            <img
              src="/branding/sold-out.png"
              alt="Sold out"
              width={512}
              height={512}
              className="h-full w-full object-contain drop-shadow-[0_12px_18px_rgba(190,40,40,0.18)]"
              draggable={false}
            />
          </motion.div>

          <h3 className="relative text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
            The love is real. We&apos;re <span className="text-[#e63b3b]">SOLD OUT!</span>
          </h3>
          <p className="relative mt-3 text-sm font-semibold text-slate-800">
            You can still join the waitlist:
          </p>
          <ul className="relative mx-auto mt-3 max-w-sm space-y-2 text-left">
            {WAITLIST_NOTES.map(({ icon: Icon, text }) => (
              <li
                key={text}
                className="flex items-start gap-2.5 rounded-xl border border-rose-100/90 bg-white/80 px-3 py-2 text-sm leading-snug text-slate-600 shadow-sm"
              >
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600">
                  <Icon size={14} strokeWidth={2.2} aria-hidden />
                </span>
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {done ? (
            <motion.div
              key="confirm"
              initial={{ opacity: 0, scale: 0.94, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ type: "spring", stiffness: 380, damping: 28 }}
              className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-5 text-center"
            >
              <motion.div
                initial={{ scale: 0.4, rotate: -12 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: "spring", stiffness: 420, damping: 18, delay: 0.05 }}
                className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-emerald-100"
              >
                <CheckCircle2 className="text-emerald-600" size={26} strokeWidth={2.1} aria-hidden />
              </motion.div>
              <p className="mt-3 text-base font-bold text-emerald-950">You’re on the waitlist</p>
              <p className="mt-1 text-sm leading-relaxed text-emerald-900/80">
                Thanks, {done.name}. We saved your interest in {done.ticketName || "this event"} for{" "}
                {done.ticketsNeeded} {done.ticketsNeeded === 1 ? "ticket" : "tickets"}.
                {done.emailSent
                  ? " You'll receive an email confirming you've joined."
                  : " Your request is saved with the organizer."}
              </p>
            </motion.div>
          ) : (
            <motion.form
              key="form"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              onSubmit={onSubmit}
              className="mt-5 space-y-3"
            >
              <label className="block text-xs font-semibold text-slate-700">
                Name
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  required
                  minLength={2}
                  maxLength={120}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal outline-none transition focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                  placeholder="Your name"
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                Email
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  required
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal outline-none transition focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                  placeholder="you@email.com"
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                Ticket tier
                <select
                  value={ticketLevelId}
                  onChange={(e) => setTicketLevelId(e.target.value)}
                  required
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal outline-none transition focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                >
                  {tiers.map((tier) => (
                    <option key={tier.id} value={tier.id}>
                      {tier.name}
                      {Number.isFinite(Number(tier.price)) ? ` · ${formatCurrency(tier.price)}` : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                Number of tickets needed
                <select
                  value={ticketsNeeded}
                  onChange={(e) => setTicketsNeeded(e.target.value)}
                  required
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal outline-none transition focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                >
                  {TICKET_COUNTS.map((count) => (
                    <option key={count} value={count}>
                      {count}
                    </option>
                  ))}
                </select>
              </label>
              {error ? <p className="text-xs font-medium text-rose-700">{error}</p> : null}
              <button
                type="submit"
                disabled={saving}
                className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-[#e63b3b] px-4 text-sm font-semibold text-white shadow-[0_8px_18px_rgba(230,59,59,0.25)] transition hover:bg-[#d73232] disabled:opacity-60"
              >
                {saving ? "Saving…" : "Join waitlist"}
              </button>
            </motion.form>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
