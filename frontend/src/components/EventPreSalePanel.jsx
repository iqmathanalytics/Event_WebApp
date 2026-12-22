import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { CheckCircle2, Sparkles } from "lucide-react";
import { joinEventPresale } from "../services/presaleService";

const TICKET_COUNTS = Array.from({ length: 10 }, (_, index) => index + 1);

const SPARKLES = [
  { className: "left-[8%] top-[18%] h-2.5 w-2.5 bg-fuchsia-400", delay: 0 },
  { className: "right-[10%] top-[12%] h-2 w-2 bg-amber-300", delay: 0.4 },
  { className: "left-[16%] bottom-[16%] h-1.5 w-1.5 bg-cyan-300", delay: 0.8 },
  { className: "right-[14%] bottom-[20%] h-3 w-3 bg-violet-400", delay: 1.1 },
  { className: "left-[46%] top-[4%] h-1.5 w-1.5 bg-pink-300", delay: 0.2 }
];

function presaleCities(event) {
  const cities = Array.isArray(event?.pre_sale_cities) ? event.pre_sale_cities : [];
  if (cities.length) {
    return cities;
  }
  const id = Number(event?.city_id);
  if (Number.isFinite(id) && id > 0) {
    return [
      {
        id,
        name: event.city_name || "City",
        label: event.city_name || "City"
      }
    ];
  }
  return [];
}

function AnimatedPresaleTicket({ reduceMotion }) {
  return (
    <div className="relative mx-auto mb-4 flex h-40 w-full max-w-[240px] items-center justify-center" aria-hidden>
      <motion.div
        className="absolute inset-x-6 inset-y-4 rounded-full bg-gradient-to-br from-fuchsia-300/50 via-violet-300/40 to-cyan-200/50 blur-2xl"
        animate={reduceMotion ? undefined : { scale: [1, 1.12, 1], opacity: [0.55, 0.9, 0.55] }}
        transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
      />

      {SPARKLES.map((sparkle) => (
        <motion.span
          key={sparkle.className}
          className={`absolute rounded-full ${sparkle.className}`}
          animate={
            reduceMotion
              ? { opacity: 0.8 }
              : { opacity: [0.2, 1, 0.2], scale: [0.7, 1.35, 0.7], rotate: [0, 45, 0] }
          }
          transition={{ duration: 1.8, repeat: Infinity, delay: sparkle.delay, ease: "easeInOut" }}
        />
      ))}

      <motion.div
        className="relative"
        initial={reduceMotion ? false : { opacity: 0, y: 14, rotate: -14 }}
        animate={
          reduceMotion
            ? { opacity: 1, y: 0, rotate: -8 }
            : { opacity: 1, y: [0, -8, 0], rotate: [-8, -3, -10, -8] }
        }
        transition={
          reduceMotion
            ? { duration: 0.2 }
            : {
                opacity: { duration: 0.45 },
                y: { duration: 2.8, repeat: Infinity, ease: "easeInOut" },
                rotate: { duration: 4.2, repeat: Infinity, ease: "easeInOut" }
              }
        }
      >
        <motion.div
          className="absolute -right-7 -top-5 h-[92px] w-[168px] rounded-2xl bg-gradient-to-br from-amber-300 to-orange-400 opacity-80 shadow-lg"
          style={{ clipPath: "polygon(0 0, 100% 0, 100% 38%, 94% 50%, 100% 62%, 100% 100%, 0 100%, 0 62%, 6% 50%, 0 38%)" }}
          animate={reduceMotion ? { rotate: 10 } : { rotate: [10, 14, 8, 10], y: [0, 3, 0] }}
          transition={{ duration: 3.6, repeat: Infinity, ease: "easeInOut" }}
        />
        <div
          className="relative h-[108px] w-[196px] overflow-hidden rounded-2xl bg-gradient-to-br from-violet-600 via-fuchsia-500 to-pink-500 shadow-[0_16px_30px_rgba(168,85,247,0.35)]"
          style={{ clipPath: "polygon(0 0, 100% 0, 100% 38%, 93% 50%, 100% 62%, 100% 100%, 0 100%, 0 62%, 7% 50%, 0 38%)" }}
        >
          <motion.div
            className="absolute inset-y-0 -left-1/2 w-1/3 skew-x-[-20deg] bg-gradient-to-r from-transparent via-white/45 to-transparent"
            animate={reduceMotion ? undefined : { x: ["0%", "420%"] }}
            transition={{ duration: 2.6, repeat: Infinity, repeatDelay: 1.1, ease: "easeInOut" }}
          />
          <div className="absolute inset-y-3 left-[62px] border-l-2 border-dashed border-white/55" />
          <div className="absolute inset-y-0 left-0 flex w-[62px] flex-col items-center justify-center text-white">
            <Sparkles size={22} strokeWidth={2} />
            <span className="mt-1 text-[9px] font-bold uppercase tracking-[0.16em]">Early</span>
          </div>
          <div className="absolute inset-y-0 left-[62px] right-2 flex flex-col items-center justify-center text-white">
            <span className="text-[10px] font-semibold uppercase tracking-[0.28em] text-white/80">Early access</span>
            <span className="mt-0.5 text-2xl font-black uppercase tracking-wide drop-shadow-sm">Pre-sale</span>
            <span className="mt-1 flex gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-200" />
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-200" />
              <span className="h-1.5 w-1.5 rounded-full bg-white" />
            </span>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

export default function EventPreSalePanel({ event }) {
  const reduceMotion = useReducedMotion();
  const cities = useMemo(() => presaleCities(event), [event]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [cityId, setCityId] = useState(cities[0]?.id ? String(cities[0].id) : "");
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
    if (!cityId) {
      setError("Choose a city.");
      return;
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      setError("Choose between 1 and 10 tickets.");
      return;
    }
    try {
      setSaving(true);
      const res = await joinEventPresale(event.id, {
        name: trimmedName,
        email: trimmedEmail,
        city_id: Number(cityId),
        tickets_needed: quantity
      });
      setDone({
        name: trimmedName,
        ticketsNeeded: Number(res?.data?.tickets_needed) || quantity,
        cityName:
          res?.data?.city_name ||
          cities.find((city) => String(city.id) === String(cityId))?.label,
        emailSent: Boolean(res?.data?.email_sent),
        message: res?.message
      });
    } catch (err) {
      setError(err?.response?.data?.message || "Could not join the pre-sale list. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const fieldClass =
    "mt-1 w-full rounded-xl border border-violet-200 bg-white px-3 py-2.5 text-sm font-normal outline-none transition focus:border-fuchsia-400 focus:ring-2 focus:ring-fuchsia-100";

  return (
    <div className="overflow-hidden rounded-2xl border border-violet-100 bg-white shadow-[0_10px_28px_rgba(124,58,237,0.12)] ring-1 ring-violet-900/[0.04]">
      <div className="p-5 max-lg:pb-[calc(8.5rem+env(safe-area-inset-bottom))] lg:p-6">
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-violet-100 via-fuchsia-50 to-cyan-50 px-3 pb-5 pt-4 text-center sm:px-5">
          <motion.div
            className="pointer-events-none absolute -left-10 -top-10 h-32 w-32 rounded-full bg-fuchsia-300/40 blur-2xl"
            animate={reduceMotion ? undefined : { x: [0, 18, 0], y: [0, 12, 0] }}
            transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
            aria-hidden
          />
          <motion.div
            className="pointer-events-none absolute -bottom-12 -right-8 h-36 w-36 rounded-full bg-cyan-300/40 blur-2xl"
            animate={reduceMotion ? undefined : { x: [0, -16, 0], y: [0, -10, 0] }}
            transition={{ duration: 7, repeat: Infinity, ease: "easeInOut" }}
            aria-hidden
          />

          <AnimatedPresaleTicket reduceMotion={reduceMotion} />

          <h3 className="relative text-lg font-black tracking-tight sm:text-xl">
            <span className="bg-gradient-to-r from-violet-700 via-fuchsia-600 to-pink-500 bg-clip-text text-transparent">
              Be first in line
            </span>
          </h3>
          <p className="relative mx-auto mt-2 max-w-sm text-sm leading-relaxed text-slate-600">
            Tickets aren’t on sale yet — and this is your chance to get ahead of the crowd. Join the
            pre-sale list and we’ll email your confirmation so you’re ready the moment booking opens.
          </p>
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
              <p className="mt-3 text-base font-bold text-emerald-950">You’re on the pre-sale list</p>
              <p className="mt-1 text-sm leading-relaxed text-emerald-900/80">
                Thanks, {done.name}. We saved your interest in {done.ticketsNeeded}{" "}
                {done.ticketsNeeded === 1 ? "ticket" : "tickets"}
                {done.cityName ? ` for ${done.cityName}` : ""}.
                {done.emailSent
                  ? " A confirmation is on its way to your inbox."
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
              <p className="text-sm font-semibold text-slate-900">Join the pre-sale list</p>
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
                  className={fieldClass}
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
                  className={fieldClass}
                  placeholder="you@email.com"
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                City
                <select
                  value={cityId}
                  onChange={(e) => setCityId(e.target.value)}
                  required
                  className={fieldClass}
                >
                  {cities.map((city) => (
                    <option key={city.id} value={city.id}>
                      {city.label || city.name}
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
                  className={fieldClass}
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
                className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-gradient-to-r from-violet-600 via-fuchsia-500 to-pink-500 px-4 text-sm font-semibold text-white shadow-[0_8px_18px_rgba(168,85,247,0.3)] transition hover:brightness-105 disabled:opacity-60"
              >
                {saving ? "Saving…" : "Join pre-sale list"}
              </button>
              <p className="text-center text-[11px] leading-relaxed text-slate-500">
                Joining does not reserve a seat or charge a card.
              </p>
            </motion.form>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
