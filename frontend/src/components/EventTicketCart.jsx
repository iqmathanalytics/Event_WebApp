import { useState } from "react";
import { Minus, Plus, Sparkles } from "lucide-react";
import { formatCurrency, formatDateUS } from "../utils/format";
import { cartTicketCount, computeCartSubtotal, isTicketLevelSaleActive } from "../utils/eventTicketLevels";
import { trackTicketTierCart } from "../utils/googleAnalytics";
import { resolveTicketLevelPalette } from "../utils/ticketLevelPalettes";

function levelMetaLine(level) {
  const parts = [];
  if (level.valid_upto) {
    parts.push(`Valid through ${formatDateUS(level.valid_upto)}`);
  }
  if (level.level_sold_out) {
    parts.push("Sold out");
  } else if (level.level_seats_remaining != null) {
    const n = Number(level.level_seats_remaining);
    parts.push(`${n} seat${n === 1 ? "" : "s"} left`);
  } else if (level.seats != null) {
    parts.push(`${level.seats} seats`);
  }
  return parts.join(" · ");
}

function TicketTierCard({
  level,
  index,
  levelList,
  qty,
  active,
  soldOut,
  lineTotal,
  totalDays,
  chartMode,
  disabled,
  ticketTotal,
  maxTickets,
  atLevelCap,
  setQty
}) {
  const palette = resolveTicketLevelPalette(level, index, levelList);
  const isLuxe = palette.key === "luxe";
  const meta = levelMetaLine(level);
  const description = String(level.description || "").trim();
  const longCopy = description.length > 160;
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      className={`ticket-tier-card rounded-2xl border p-3.5 transition-all duration-300 sm:p-4 ${
        soldOut && qty <= 0
          ? "border-slate-200 bg-slate-50 opacity-75"
          : soldOut
            ? "border-rose-200 bg-rose-50/40"
          : active
            ? `ticket-tier-card--active ${palette.cardActive}`
            : palette.cardIdle
      }`}
      style={
        soldOut || !palette.styles
          ? undefined
          : active
            ? { ...palette.styles.cardIdle, ...palette.styles.cardActive }
            : palette.styles.cardIdle
      }
    >
      {(palette.animateShine || active) && !soldOut ? (
        <div
          className={`ticket-tier-shine ${palette.animateShine ? "ticket-tier-shine--fast" : ""}`}
          aria-hidden
        />
      ) : null}
      {palette.animateGlow && active && !soldOut ? (
        <div
          className={`ticket-tier-glow ${palette.glow || ""}`}
          style={palette.styles?.glow}
          aria-hidden
        />
      ) : null}

      <div className="relative z-[2] flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <span
            className={`inline-flex min-w-0 max-w-[70%] items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold tracking-wide ${
              soldOut ? "bg-slate-200 text-slate-600" : palette.badge
            }`}
            style={soldOut ? undefined : palette.styles?.badge}
          >
            {isLuxe && !soldOut ? <Sparkles className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} /> : null}
            <span className="truncate">{level.name}</span>
          </span>
          {chartMode ? (
            soldOut ? (
              <span className="shrink-0 rounded-full bg-slate-200 px-2.5 py-1 text-xs font-bold uppercase tracking-wide text-slate-600 lg:text-[10px]">
                Sold out
              </span>
            ) : active ? (
              <span
                className={`shrink-0 text-sm font-extrabold tabular-nums ${palette.qty}`}
                style={palette.styles?.qty}
              >
                {qty} selected
              </span>
            ) : null
          ) : (
            <p
              className={`shrink-0 text-right text-lg font-extrabold leading-none tabular-nums ${
                soldOut ? "text-slate-500" : palette.price
              }`}
              style={soldOut ? undefined : palette.styles?.price}
            >
              {formatCurrency(level.price)}
              <span
                className={`mt-0.5 block text-xs font-semibold tracking-wide lg:text-[10px] ${
                  soldOut ? "text-slate-400" : palette.priceMuted
                }`}
                style={soldOut ? undefined : palette.styles?.priceMuted}
              >
                per ticket
              </span>
            </p>
          )}
        </div>

        {description ? (
          <div className="rounded-xl bg-white/55 px-3 py-2.5 ring-1 ring-black/[0.04]">
            <p
              className={`text-[13px] leading-6 ${soldOut ? "text-slate-500" : palette.desc} ${
                longCopy && !expanded ? "line-clamp-3" : ""
              }`}
            >
              {description}
            </p>
            {longCopy ? (
              <button
                type="button"
                onClick={() => setExpanded((open) => !open)}
                className="mt-1.5 inline-flex min-h-11 items-center text-xs font-bold text-slate-700 underline-offset-2 hover:underline lg:min-h-0 lg:text-[11px]"
              >
                {expanded ? "Show less" : "Read more"}
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-3 border-t border-black/[0.06] pt-3">
          <div className="min-w-0">
            {chartMode ? (
              meta && !soldOut ? (
                <p className="text-xs font-semibold leading-snug text-slate-600 lg:text-[11px]">{meta}</p>
              ) : null
            ) : soldOut ? (
              <span className="inline-flex rounded-full bg-slate-200 px-2.5 py-1 text-xs font-bold uppercase text-slate-600 lg:text-[10px]">
                Sold out
              </span>
            ) : meta ? (
              <p className="text-xs font-semibold leading-snug text-slate-600 lg:text-[11px]">{meta}</p>
            ) : (
              <p className="text-xs font-medium text-slate-400 lg:text-[11px]">Ready to add</p>
            )}
            {active && !soldOut ? (
              <p
                className={`mt-1 text-xs font-bold tabular-nums ${palette.lineTotal}`}
                style={palette.styles?.lineTotal}
              >
                {formatCurrency(lineTotal)}
                {totalDays > 1 ? ` · ${totalDays}d` : ""}
              </p>
            ) : null}
          </div>

          {chartMode ? (
            <p
              className={`shrink-0 text-right text-lg font-extrabold leading-none tabular-nums ${
                soldOut ? "text-slate-500" : palette.price
              }`}
              style={soldOut ? undefined : palette.styles?.price}
            >
              {formatCurrency(level.price)}
              <span
                className={`mt-0.5 block text-xs font-semibold tracking-wide lg:text-[10px] ${
                  soldOut ? "text-slate-400" : palette.priceMuted
                }`}
                style={soldOut ? undefined : palette.styles?.priceMuted}
              >
                per ticket
              </span>
            </p>
          ) : (
            <div className="flex shrink-0 flex-col items-end gap-1">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={disabled || qty <= 0}
                  onClick={() => setQty(level.id, qty - 1)}
                  aria-label={`Remove one ${level.name}`}
                  className={`flex h-11 w-11 items-center justify-center rounded-full border-2 transition-all duration-200 disabled:opacity-35 lg:h-10 lg:w-10 ${
                    active && !soldOut ? palette.btnActive : palette.btn
                  }`}
                  style={
                    soldOut ? undefined : active ? palette.styles?.btnActive : palette.styles?.btn
                  }
                >
                  <Minus className="h-4 w-4" strokeWidth={2.5} />
                </button>
                <span
                  className={`min-w-[2rem] text-center text-base font-extrabold tabular-nums ${
                    soldOut ? "text-slate-400" : palette.qty
                  }`}
                  style={soldOut ? undefined : palette.styles?.qty}
                >
                  {qty}
                </span>
                <button
                  type="button"
                  disabled={
                    disabled ||
                    soldOut ||
                    ticketTotal >= (maxTickets > 0 ? maxTickets : 50) ||
                    atLevelCap
                  }
                  onClick={() => setQty(level.id, qty + 1)}
                  aria-label={`Add one ${level.name}`}
                  className={`flex h-11 w-11 items-center justify-center rounded-full border-2 transition-all duration-200 disabled:opacity-35 lg:h-10 lg:w-10 ${
                    active && !soldOut ? palette.btnActive : palette.btn
                  }`}
                  style={
                    soldOut ? undefined : active ? palette.styles?.btnActive : palette.styles?.btn
                  }
                >
                  <Plus className="h-4 w-4" strokeWidth={2.5} />
                </button>
              </div>
              {!active && !soldOut ? (
                <p className="text-xs font-medium text-slate-400 lg:text-[10px]">Tap + to add</p>
              ) : null}
              {soldOut && qty > 0 ? (
                <p className="max-w-[9.5rem] text-right text-[11px] font-semibold leading-snug text-rose-700">
                  Sold out. Use minus to remove.
                </p>
              ) : null}
              {!soldOut && level.level_seats_remaining != null && qty > Number(level.level_seats_remaining) ? (
                <p className="max-w-[9.5rem] text-right text-[11px] font-semibold leading-snug text-rose-700">
                  Only {Number(level.level_seats_remaining)} left. Reduce the quantity.
                </p>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * @param {"quantity"|"chart"} selectionMode
 *   quantity — guest picks amounts with +/- (general admission)
 *   chart — read-only tiers; seats are chosen on the seating chart
 */
export default function EventTicketCart({
  levels,
  cart,
  onChange,
  totalDays = 1,
  maxTickets = 50,
  disabled = false,
  eventId = null,
  selectionMode = "quantity"
}) {
  const chartMode = selectionMode === "chart";
  const ticketTotal = cartTicketCount(cart);
  const subtotal = computeCartSubtotal(levels, cart, totalDays);
  const levelList = levels || [];

  const setQty = (levelId, next) => {
    if (chartMode || typeof onChange !== "function") {
      return;
    }
    const level = levelList.find((l) => l.id === levelId);
    const prevQty = Number(cart[levelId]) || 0;
    const requested = Math.floor(Number(next));
    if (!Number.isFinite(requested)) {
      return;
    }
    // A sold-out or closed tier can only be reduced, so a saved cart can still be cleared.
    if (requested < prevQty) {
      onChange({ ...cart, [levelId]: Math.max(0, requested) });
      return;
    }
    const closed = Boolean(level?.level_sold_out) || (level && !isTicketLevelSaleActive(level));
    if (closed) {
      return;
    }
    const cap = maxTickets > 0 ? maxTickets : 50;
    const others = ticketTotal - prevQty;
    let allowed = Math.max(0, cap - others);
    if (level?.level_seats_remaining != null) {
      allowed = Math.min(allowed, Math.max(0, Number(level.level_seats_remaining)));
    }
    const qty = Math.max(0, Math.min(allowed, requested));
    if (qty === prevQty) {
      return;
    }
    onChange({ ...cart, [levelId]: qty });
    if (eventId && qty > prevQty) {
      const palette = level ? resolveTicketLevelPalette(level, levelList.indexOf(level), levelList) : null;
      trackTicketTierCart({
        eventId,
        levelId,
        levelName: level?.name,
        tierKey: palette?.key,
        quantity: qty - prevQty
      });
    }
  };

  return (
    <div className="ticket-cart space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-slate-200/80 pb-3">
        <div>
          <p className="ticket-cart-header-shimmer bg-gradient-to-r from-slate-800 via-amber-700 to-slate-800 bg-clip-text text-xs font-bold uppercase tracking-[0.2em] text-transparent lg:text-[10px]">
            {chartMode ? "Ticket tiers" : "Select tickets"}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            {chartMode
              ? "Prices and availability by tier — pick seats with the chart button above"
              : "Each tier has its own experience & price"}
          </p>
        </div>
        {!chartMode ? (
          <div className="rounded-full border border-slate-200/90 bg-white/80 px-3 py-1.5 shadow-sm backdrop-blur-sm">
            <p className="text-xs font-semibold tabular-nums text-slate-700">
              <span className="text-slate-900">{ticketTotal}</span> in cart
              <span className="mx-1.5 text-slate-300">·</span>
              <span className="bg-gradient-to-r from-amber-700 to-amber-500 bg-clip-text font-bold text-transparent">
                {formatCurrency(subtotal)}
              </span>
              {totalDays > 1 ? <span className="text-slate-500"> · {totalDays} days</span> : null}
            </p>
          </div>
        ) : null}
      </div>

      <div className="space-y-3">
        {levelList.map((level, index) => {
          const qty = Number(cart?.[level.id]) || 0;
          return (
            <TicketTierCard
              key={level.id}
              level={level}
              index={index}
              levelList={levelList}
              qty={qty}
              active={qty > 0}
              soldOut={Boolean(level.level_sold_out)}
              lineTotal={Number(level.price || 0) * qty * Math.max(1, totalDays)}
              totalDays={totalDays}
              chartMode={chartMode}
              disabled={disabled}
              ticketTotal={ticketTotal}
              maxTickets={maxTickets}
              atLevelCap={
                level.level_seats_remaining != null && qty >= Number(level.level_seats_remaining)
              }
              setQty={setQty}
            />
          );
        })}
      </div>

      {!chartMode && ticketTotal < 1 ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/80 py-3 text-center text-xs font-medium text-slate-500">
          Choose at least one ticket to continue
        </p>
      ) : null}
    </div>
  );
}
