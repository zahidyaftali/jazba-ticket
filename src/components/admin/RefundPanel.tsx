import React, { useEffect, useState } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import type { Booking } from "../../services/backendService";
import { refundOrder, type RefundMode } from "../../services/adminOrdersService";
import { useAdmin } from "./AdminContext";
import { btnDark, btnOutline, fmtDateTime, inputCls, labelCls, money, overline } from "./ui";

/** Same as ADMIN_FEE_RATE in api/_lib/refunds.ts (the refund policy). */
const ADMIN_FEE_RATE = 0.1;

/** Refund a card order through Stripe and cancel its tickets, in one step
 *  (full admins only; the server checks again). The amounts here are a
 *  preview — the server works them out from Stripe's own record. */
export default function RefundPanel({ b }: { b: Booking }) {
  const { access, notify, fail, reload } = useAdmin();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<RefundMode>("full");
  const [custom, setCustom] = useState("");
  const [cancel, setCancel] = useState(true);
  const [notifyBuyer, setNotifyBuyer] = useState(true);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const alreadyCancelled = b.bookingStatus === "cancelled";
  useEffect(() => {
    setOpen(false);
    setMode("full");
    setCustom("");
    setCancel(!alreadyCancelled);
    setNotifyBuyer(true);
    setReason("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.id]);

  if (!access?.full || b.paymentMethod !== "stripe" || b.paymentStatus !== "paid") return null;

  const currency = (b.refundCurrency || b.currency || "USD").toUpperCase();
  const paidMinor =
    b.currency && typeof b.amountLocal === "number" ? Math.round(b.amountLocal * 100) : Math.round((Number(b.amount) || 0) * 100);
  const refundedMinor = Number(b.refundedMinor) || 0;
  const leftMinor = Math.max(0, paidMinor - refundedMinor);
  const lessFeeMinor = Math.max(0, Math.min(leftMinor, paidMinor - Math.round(paidMinor * ADMIN_FEE_RATE) - refundedMinor));
  const customMinor = Math.round(Number(custom) * 100);
  const amountMinor =
    leftMinor === 0 ? 0 : mode === "full" ? leftMinor : mode === "less-fee" ? lessFeeMinor : Number.isFinite(customMinor) ? customMinor : 0;
  const fmt = (minor: number) => money(minor / 100, currency);

  const customInvalid = mode === "custom" && (!(customMinor > 0) || customMinor > leftMinor);
  const nothingToDo = amountMinor === 0 && (!cancel || alreadyCancelled);
  const effectiveMode: RefundMode = leftMinor === 0 ? "none" : mode;

  const submit = async () => {
    if (customInvalid || nothingToDo || busy) return;
    const what = [
      amountMinor > 0 ? `refund ${fmt(amountMinor)} to the buyer's card` : "",
      cancel && !alreadyCancelled ? "cancel the order and its tickets" : "",
    ]
      .filter(Boolean)
      .join(" and ");
    if (!window.confirm(`This will ${what}${notifyBuyer ? ", and email the buyer" : ""}. It can't be undone. Continue?`)) return;
    setBusy(true);
    const res = await refundOrder({
      orderId: b.id || "",
      mode: effectiveMode,
      amount: mode === "custom" ? customMinor / 100 : undefined,
      cancel: cancel && !alreadyCancelled,
      notify: notifyBuyer,
      reason: reason.trim(),
    });
    setBusy(false);
    if ("error" in res) {
      fail(res.error);
      return;
    }
    const r = res.result;
    notify(
      [
        r.refunded > 0 ? `Refunded ${money(r.refunded, r.currency)}` : "",
        r.passesCancelled ? `cancelled ${r.passesCancelled} ticket${r.passesCancelled === 1 ? "" : "s"}` : r.cancelled && !alreadyCancelled ? "cancelled the order" : "",
        r.emailedTo ? `emailed ${r.emailedTo}` : "",
      ]
        .filter(Boolean)
        .join(", ")
        .replace(/^./, (c) => c.toUpperCase()) + ".",
    );
    setOpen(false);
    reload();
  };

  const choice = (id: RefundMode, title: string, sub?: string) => (
    <label key={id} className="flex items-start gap-2.5 py-1.5 cursor-pointer">
      <input type="radio" name="refund-mode" checked={mode === id} onChange={() => setMode(id)} className="mt-1 accent-black" />
      <span className="text-sm">
        <span className="font-bold">{title}</span>
        {sub && <span className="block text-[11px] text-[#8a8a8a]">{sub}</span>}
      </span>
    </label>
  );

  return (
    <div className="mt-6 border-t border-[#efefef] pt-5">
      <span className={`${overline} text-[#8a8a8a] flex items-center gap-1.5`}>
        <RotateCcw className="w-3.5 h-3.5" /> Refund
      </span>
      {refundedMinor > 0 && (
        <p className="text-xs text-[#333] mt-2">
          <span className="font-bold">{refundedMinor >= paidMinor ? "Refunded in full" : `Refunded ${fmt(refundedMinor)} of ${fmt(paidMinor)}`}</span>
          {b.refundedAt && <> · {fmtDateTime(b.refundedAt)}</>}
          {b.refundedBy && <> · by {b.refundedBy}</>}
          {b.refundReason && <span className="block text-[#8a8a8a]">“{b.refundReason}”</span>}
        </p>
      )}

      {!open ? (
        leftMinor > 0 || !alreadyCancelled ? (
          <button type="button" className={`${btnOutline} mt-3`} onClick={() => setOpen(true)}>
            {leftMinor > 0 ? "Refund this order…" : "Cancel the tickets…"}
          </button>
        ) : null
      ) : (
        <div className="mt-3 border border-[#e4e4e4] p-4 space-y-3">
          {leftMinor > 0 ? (
            <div>
              {choice("full", `Full refund — ${fmt(leftMinor)}`, refundedMinor > 0 ? "Everything not refunded yet" : "Event cancelled, or within 24 hours of booking")}
              {lessFeeMinor > 0 &&
                lessFeeMinor < leftMinor &&
                choice("less-fee", `Keep the 10% admin fee — refund ${fmt(lessFeeMinor)}`, "Cancelled more than 24 hours after booking (refund policy)")}
              {choice("custom", "Another amount")}
              {mode === "custom" && (
                <div className="pl-6 mt-1">
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={custom}
                    onChange={(e) => setCustom(e.target.value)}
                    placeholder={`Up to ${(leftMinor / 100).toFixed(2)}`}
                    className={inputCls}
                    aria-label={`Amount to refund in ${currency}`}
                  />
                  {customInvalid && custom !== "" && (
                    <p className="text-[11px] text-[#7a2f2f] mt-1">Enter an amount up to {fmt(leftMinor)}.</p>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-[#333]">This payment has been refunded in full. You can still cancel the tickets.</p>
          )}

          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={cancel && !alreadyCancelled}
              disabled={alreadyCancelled}
              onChange={(e) => setCancel(e.target.checked)}
              className="accent-black"
            />
            {alreadyCancelled ? "The order is already cancelled" : "Cancel the order and its tickets (they stop working at the door)"}
          </label>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" checked={notifyBuyer} onChange={(e) => setNotifyBuyer(e.target.checked)} className="accent-black" />
            Email the buyer{b.billingEmail ? ` (${b.billingEmail})` : ""}
          </label>
          <div>
            <label className={labelCls}>Reason (kept on the order{notifyBuyer ? " and shown in the email" : ""})</label>
            <input
              type="text"
              value={reason}
              maxLength={300}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Can no longer attend"
              className={inputCls}
            />
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" className={btnDark} onClick={submit} disabled={busy || customInvalid || nothingToDo}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
              {busy
                ? "Working…"
                : amountMinor > 0
                  ? `Refund ${fmt(amountMinor)}${cancel && !alreadyCancelled ? " and cancel" : ""}`
                  : "Cancel the tickets"}
            </button>
            <button type="button" className={btnOutline} onClick={() => setOpen(false)} disabled={busy}>
              Close
            </button>
          </div>
          <p className="text-[11px] text-[#8a8a8a]">
            The money goes back to the card through Stripe, usually within 5–10 working days. Cancelled places go back on sale.
          </p>
        </div>
      )}
    </div>
  );
}
