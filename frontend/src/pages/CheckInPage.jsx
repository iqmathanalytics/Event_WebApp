import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { CheckCircle2, ScanLine, Ticket, X } from "lucide-react";
import { checkInTicket, lookupCheckInTicket } from "../services/checkInService";
import { fetchPublicCheckInLinkInfo } from "../services/checkInLinkService";
import { formatCurrency, formatDateUS } from "../utils/format";
import { normalizeCheckInCodeInput } from "../utils/bookingCheckIn";
import { useRouteContentReady } from "../context/RouteContentReadyContext";

const SCANNER_ID = "venue-check-in-scanner";
const SCAN_COOLDOWN_MS = 1200;

function ResultDetails({ booking }) {
  if (!booking) {
    return null;
  }
  const dates = (booking.selected_dates || []).map((d) => formatDateUS(d)).join(", ");

  return (
    <dl className="mt-3 grid gap-2.5 text-sm">
      <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
        <dt className="text-slate-500">Event</dt>
        <dd className="font-semibold text-slate-900">{booking.event_title}</dd>
      </div>
      <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
        <dt className="text-slate-500">Guest</dt>
        <dd className="font-semibold text-slate-900">{booking.guest_name}</dd>
      </div>
      <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
        <dt className="text-slate-500">Tickets</dt>
        <dd className="font-semibold text-slate-900">{booking.attendee_count}</dd>
      </div>
      <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
        <dt className="text-slate-500">Total</dt>
        <dd className="font-semibold tabular-nums text-slate-900">
          {formatCurrency(booking.total_amount)}
        </dd>
      </div>
      {booking.selected_seats_label ? (
        <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
          <dt className="text-slate-500">Seats</dt>
          <dd className="font-medium text-slate-800">{booking.selected_seats_label}</dd>
        </div>
      ) : null}
      {dates ? (
        <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
          <dt className="text-slate-500">Date(s)</dt>
          <dd className="font-medium text-slate-800">{dates}</dd>
        </div>
      ) : null}
      <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
        <dt className="text-slate-500">Booking</dt>
        <dd className="font-semibold text-slate-900">{booking.booking_ref}</dd>
      </div>
    </dl>
  );
}

function ResultModal({
  open,
  booking,
  success,
  error,
  busy,
  code,
  onScanNext,
  onCheckIn,
  onLookup,
  onClose
}) {
  if (!open) {
    return null;
  }

  const alreadyIn = Boolean(booking?.already_checked_in);
  const needsCheckIn = Boolean(booking && !alreadyIn);
  const tone = error
    ? "rose"
    : alreadyIn && !success?.toLowerCase?.().includes("successfully")
      ? "amber"
      : "emerald";

  const banner =
    tone === "rose"
      ? "border-rose-200 bg-rose-50 text-rose-900"
      : tone === "amber"
        ? "border-amber-200 bg-amber-50 text-amber-950"
        : "border-emerald-200 bg-emerald-50 text-emerald-950";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-3 sm:items-center sm:p-4">
      <button
        type="button"
        aria-label="Close result"
        className="absolute inset-0 cursor-default"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="check-in-result-title"
        className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className={`border-b px-4 py-3 ${banner}`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p id="check-in-result-title" className="text-sm font-bold">
                {error
                  ? "Check-in issue"
                  : needsCheckIn
                    ? "Ticket found"
                    : success?.toLowerCase?.().includes("successfully")
                      ? "Checked in"
                      : alreadyIn
                        ? "Already checked in"
                        : "Checked in"}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed opacity-90">
                {error ||
                  success ||
                  (needsCheckIn
                    ? "Confirm to check this guest in."
                    : alreadyIn
                      ? "This guest was already checked in."
                      : "Ready for the next guest.")}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/70 text-slate-700"
              aria-label="Close"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>

        <div className="max-h-[55vh] overflow-y-auto px-4 py-3">
          {code ? (
            <p className="truncate rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-600">
              {code}
            </p>
          ) : null}
          <ResultDetails booking={booking} />
          {!booking && !error ? (
            <p className="mt-3 text-sm text-slate-500">No ticket details to show.</p>
          ) : null}
        </div>

        <div className="flex flex-col gap-2 border-t border-slate-100 bg-slate-50/80 px-4 py-3">
          {needsCheckIn ? (
            <button
              type="button"
              disabled={busy}
              onClick={onCheckIn}
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden />
              {busy ? "Checking in…" : "Check in guest"}
            </button>
          ) : null}
          {booking && !needsCheckIn ? (
            <button
              type="button"
              disabled={busy}
              onClick={onScanNext}
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <ScanLine className="h-4 w-4" aria-hidden />
              Scan next
            </button>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            {error || needsCheckIn ? (
              <button
                type="button"
                disabled={busy}
                onClick={onScanNext}
                className="inline-flex min-h-10 items-center justify-center rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-800 disabled:opacity-50"
              >
                Clear & next
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={onLookup}
                className="inline-flex min-h-10 items-center justify-center rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-800 disabled:opacity-50"
              >
                Look up again
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="inline-flex min-h-10 items-center justify-center rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-800 disabled:opacity-50"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function CheckInPage() {
  const { token: linkTokenParam } = useParams();
  const linkToken = String(linkTokenParam || "").trim().toLowerCase();
  const isShareLink = Boolean(linkToken);
  const [searchParams, setSearchParams] = useSearchParams();
  const [codeInput, setCodeInput] = useState(() => searchParams.get("code") || "");
  const [booking, setBooking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [resultOpen, setResultOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [cameraHint, setCameraHint] = useState("Tap Start camera to scan.");
  const [linkInfo, setLinkInfo] = useState(null);
  const [linkStatus, setLinkStatus] = useState(isShareLink ? "loading" : "ready");
  const scannerRef = useRef(null);
  const requestIdRef = useRef(0);
  const lastHandledCodeRef = useRef("");
  const lastScanAtRef = useRef(0);
  const pauseScansRef = useRef(false);
  const runCheckInRef = useRef(null);
  const runLookupOnlyRef = useRef(null);
  const mountedCodeHandledRef = useRef(false);

  useRouteContentReady(false);

  useEffect(() => {
    if (!isShareLink) {
      setLinkInfo(null);
      setLinkStatus("ready");
      return;
    }
    let cancelled = false;
    setLinkStatus("loading");
    setError("");
    void fetchPublicCheckInLinkInfo(linkToken)
      .then((res) => {
        if (cancelled) {
          return;
        }
        setLinkInfo(res?.data || null);
        setLinkStatus("ready");
      })
      .catch((err) => {
        if (cancelled) {
          return;
        }
        setLinkInfo(null);
        setLinkStatus("invalid");
        setError(err?.response?.data?.message || "This check-in link is invalid or revoked.");
      });
    return () => {
      cancelled = true;
    };
  }, [isShareLink, linkToken]);

  const stopScanner = useCallback(async () => {
    const scanner = scannerRef.current;
    scannerRef.current = null;
    setScanning(false);
    if (!scanner) {
      return;
    }
    try {
      await scanner.stop();
    } catch (_err) {
      /* already stopped */
    }
    try {
      await scanner.clear();
    } catch (_err) {
      /* ignore */
    }
  }, []);

  const clearForNext = useCallback(
    ({ keepCamera = true } = {}) => {
      pauseScansRef.current = false;
      lastHandledCodeRef.current = "";
      lastScanAtRef.current = 0;
      setCodeInput("");
      setBooking(null);
      setError("");
      setSuccess("");
      setResultOpen(false);
      if (!isShareLink) {
        setSearchParams({}, { replace: true });
      }
      if (!keepCamera && scanning) {
        void stopScanner();
      }
    },
    [isShareLink, scanning, setSearchParams, stopScanner]
  );

  const runCheckIn = useCallback(
    async (rawCode, { updateUrl = true, openResult = true } = {}) => {
      if (isShareLink && linkStatus !== "ready") {
        setError("This check-in link is not available.");
        setResultOpen(true);
        return null;
      }
      const code = normalizeCheckInCodeInput(rawCode);
      if (!code) {
        setError("Scan a ticket QR or enter a code.");
        setResultOpen(true);
        return null;
      }

      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      pauseScansRef.current = true;
      setBusy(true);
      setError("");
      setSuccess("");
      setCodeInput(code);

      try {
        const res = await checkInTicket(code, { linkToken: isShareLink ? linkToken : "" });
        if (requestIdRef.current !== requestId) {
          return null;
        }
        const payload = res?.data;
        const nextBooking = payload?.booking ?? null;
        lastHandledCodeRef.current = code;
        setBooking(nextBooking);
        setSuccess(res?.message || payload?.message || "Guest checked in.");
        if (openResult) {
          setResultOpen(true);
        }
        if (updateUrl && !isShareLink) {
          setSearchParams({ code }, { replace: true });
        }
        return nextBooking;
      } catch (err) {
        if (requestIdRef.current !== requestId) {
          return null;
        }
        setBooking(null);
        lastHandledCodeRef.current = code;
        setError(err?.response?.data?.message || "Check-in failed.");
        if (openResult) {
          setResultOpen(true);
        }
        return null;
      } finally {
        if (requestIdRef.current === requestId) {
          setBusy(false);
        }
      }
    },
    [isShareLink, linkStatus, linkToken, setSearchParams]
  );

  runCheckInRef.current = runCheckIn;

  const runLookupOnly = useCallback(
    async (rawCode) => {
      if (isShareLink && linkStatus !== "ready") {
        setError("This check-in link is not available.");
        setResultOpen(true);
        return;
      }
      const code = normalizeCheckInCodeInput(rawCode);
      if (!code) {
        setError("Enter a ticket code.");
        setResultOpen(true);
        return;
      }
      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      pauseScansRef.current = true;
      setBusy(true);
      setError("");
      setSuccess("");
      setCodeInput(code);
      try {
        const res = await lookupCheckInTicket(code, { linkToken: isShareLink ? linkToken : "" });
        if (requestIdRef.current !== requestId) {
          return;
        }
        setBooking(res?.data ?? null);
        lastHandledCodeRef.current = code;
        setResultOpen(true);
        if (!isShareLink) {
          setSearchParams({ code }, { replace: true });
        }
      } catch (err) {
        if (requestIdRef.current !== requestId) {
          return;
        }
        setBooking(null);
        lastHandledCodeRef.current = code;
        setError(err?.response?.data?.message || "Could not look up this ticket.");
        setResultOpen(true);
      } finally {
        if (requestIdRef.current === requestId) {
          setBusy(false);
        }
      }
    },
    [isShareLink, linkStatus, linkToken, setSearchParams]
  );

  runLookupOnlyRef.current = runLookupOnly;

  const startScanner = useCallback(async () => {
    setError("");
    setCameraHint("Starting camera…");
    try {
      const { Html5Qrcode } = await import("html5-qrcode");
      const cameras = await Html5Qrcode.getCameras();
      const preferred =
        cameras.find((c) => /back|rear|environment/i.test(String(c.label || ""))) || cameras[0];
      if (!preferred?.id) {
        throw new Error("No camera");
      }
      if (scannerRef.current) {
        await stopScanner();
      }
      scannerRef.current = new Html5Qrcode(SCANNER_ID, {
        verbose: false,
        experimentalFeatures: { useBarCodeDetectorIfSupported: true }
      });
      setScanning(true);
      await scannerRef.current.start(
        preferred.id,
        {
          fps: 20,
          // Natural camera preview; only this centered square is scanned.
          qrbox: (viewW, viewH) => {
            const edge = Math.min(200, Math.floor(Math.min(viewW, viewH) * 0.55));
            return { width: edge, height: edge };
          }
        },
        (decoded) => {
          if (pauseScansRef.current) {
            return;
          }
          const now = Date.now();
          if (now - lastScanAtRef.current < SCAN_COOLDOWN_MS) {
            return;
          }
          const code = normalizeCheckInCodeInput(decoded);
          if (!code || code === lastHandledCodeRef.current) {
            return;
          }
          lastScanAtRef.current = now;
          // Lookup only — check-in happens from the popup button.
          void runLookupOnlyRef.current?.(code);
        },
        () => {}
      );
      setCameraHint("Point at the QR");
    } catch (_err) {
      await stopScanner();
      setCameraHint("");
      setError("Camera access failed. Allow camera permission or enter the code manually.");
      setResultOpen(true);
    }
  }, [stopScanner]);

  useEffect(() => {
    return () => {
      void stopScanner();
    };
  }, [stopScanner]);

  useEffect(() => {
    if (mountedCodeHandledRef.current) {
      return;
    }
    if (isShareLink && linkStatus !== "ready") {
      return;
    }
    const initial = searchParams.get("code");
    if (!initial) {
      return;
    }
    mountedCodeHandledRef.current = true;
    void runLookupOnly(initial);
  }, [isShareLink, linkStatus, runLookupOnly, searchParams]);

  const linkBlocked = isShareLink && linkStatus !== "ready";

  return (
    <div className="min-h-screen bg-[linear-gradient(165deg,#f8fafc_0%,#f1f5f9_45%,#f8fafc_100%)]">
      <div className="mx-auto flex min-h-screen max-w-md flex-col gap-3 px-3 py-4 sm:px-4 sm:py-6">
        <header className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-white shadow-md">
            <Ticket className="h-5 w-5" aria-hidden />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
              Book My Tickets
            </p>
            <h1 className="text-lg font-bold tracking-tight text-slate-900">Venue check-in</h1>
            <p className="mt-0.5 text-xs leading-snug text-slate-600">
              {isShareLink
                ? "Scan tickets for this event — results open in a popup."
                : "Scan, confirm in the popup, then tap Scan next."}
            </p>
          </div>
        </header>

        {isShareLink && linkStatus === "loading" ? (
          <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
            Validating check-in link…
          </p>
        ) : null}

        {isShareLink && linkStatus === "ready" && linkInfo?.event ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
              {linkInfo.label || "Door staff"}
            </p>
            <p className="mt-0.5 text-sm font-bold text-emerald-950">{linkInfo.event.title}</p>
          </div>
        ) : null}

        {!linkBlocked ? (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 shadow-lg">
            <div className="relative bg-black">
              <div
                id={SCANNER_ID}
                className={`check-in-scanner w-full ${scanning ? "min-h-[280px]" : "hidden min-h-0"}`}
              />
              {scanning ? (
                <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center" aria-hidden>
                  <div className="check-in-viewfinder relative h-[200px] w-[200px] max-h-[55%] max-w-[70%]">
                    <span className="absolute left-0 top-0 h-7 w-7 border-l-[3px] border-t-[3px] border-white" />
                    <span className="absolute right-0 top-0 h-7 w-7 border-r-[3px] border-t-[3px] border-white" />
                    <span className="absolute bottom-0 left-0 h-7 w-7 border-b-[3px] border-l-[3px] border-white" />
                    <span className="absolute bottom-0 right-0 h-7 w-7 border-b-[3px] border-r-[3px] border-white" />
                    <span className="absolute inset-x-[12%] top-1/2 h-px -translate-y-1/2 bg-emerald-400/80" />
                  </div>
                </div>
              ) : null}
              {!scanning ? (
                <div className="flex min-h-[140px] flex-col items-center justify-center gap-2.5 px-4 py-5 text-center">
                  <div className="grid h-11 w-11 place-content-center rounded-xl bg-white/10 text-white ring-1 ring-white/15">
                    <ScanLine className="h-5 w-5" aria-hidden />
                  </div>
                  <p className="text-sm font-semibold text-white">Camera ready</p>
                  <p className="text-[11px] leading-relaxed text-slate-300">
                    {cameraHint || "Use the rear camera for the guest QR."}
                  </p>
                  <button
                    type="button"
                    onClick={() => void startScanner()}
                    className="pointer-events-auto inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-white px-4 text-sm font-semibold text-slate-900"
                  >
                    <ScanLine className="h-3.5 w-3.5" aria-hidden />
                    Start camera
                  </button>
                </div>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-3 py-2">
              <p className="text-[11px] text-slate-300">
                {scanning ? cameraHint || "Scanner live" : "Camera stopped"}
                {busy ? " · Working…" : ""}
              </p>
              {scanning ? (
                <button
                  type="button"
                  onClick={() => void stopScanner()}
                  className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-xs font-semibold text-white"
                >
                  Stop
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startScanner()}
                  className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-white px-3 text-xs font-semibold text-slate-900"
                >
                  <ScanLine className="h-3.5 w-3.5" aria-hidden />
                  Start
                </button>
              )}
            </div>
          </section>
        ) : null}

        {linkBlocked && error ? (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
            {error}
          </p>
        ) : null}

        {!resultOpen && (success || error) && !linkBlocked ? (
          <button
            type="button"
            onClick={() => setResultOpen(true)}
            className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-left text-sm text-slate-700 shadow-sm"
          >
            {error || success} · Tap to open details
          </button>
        ) : null}
      </div>

      <ResultModal
        open={resultOpen && !linkBlocked}
        booking={booking}
        success={success}
        error={error}
        busy={busy}
        code={codeInput}
        onScanNext={() => clearForNext({ keepCamera: true })}
        onCheckIn={() => void runCheckIn(codeInput, { updateUrl: false, openResult: true })}
        onLookup={() => void runLookupOnly(codeInput)}
        onClose={() => {
          pauseScansRef.current = false;
          setResultOpen(false);
        }}
      />
    </div>
  );
}
