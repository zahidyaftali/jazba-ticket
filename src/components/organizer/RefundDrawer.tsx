import React, { useState } from "react";
import { Loader2, RotateCcw, Send } from "lucide-react";
import { refundOrganizerOrder, type OrgRefundInput } from "../../services/organizerToolsService";
import type { OrganizerOrder } from "../../services/organizerService";
import { Detail, Drawer, btnOutline, btnPrimary, inputCls, labelCls, money } from "../admin/ui";
import { useOrg } from "./OrganizerContext";

/** The 10% admin fee kept on a cancellation more than 24 hours after
 *  booking (refund policy; api/_lib/refunds.ts ADMIN_FEE_RATE). */
const ADMIN_FEE_RATE = 0.1;

/** Refund a card order: at once when the organiser is allowed to, else as a
 *  request for the Jazba team (api/_lib/organizerTools.ts refundForOrganizer). */
export function RefundDrawer({ order, onClose }: { order: OrganizerOrder | null; onClose: () => void }) {
  const { access, toolOrgId, notify, reload } = useOrg();
  const [mode, setMode] = useState<OrgRefundInput["mode"]>("full");
  const [amount, setAmount] = useState("");
  const [cancel, setCancel] = useState(true);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const direct = access.refunds === "direct";

  if (!order) return null;
  const currency = order.currency || "USD";
  const paid = currency === "USD" ? order.amountUsd : order.amountLocal;
  const refunded = Math.max(0, order.refundedLocal || 0);
  const left = Math.max(0, paid - refunded);
  const lessFee = Math.max(0, Math.min(left, paid - Math.round(paid * ADMIN_FEE_RATE * 100) / 100 - refunded));
  const custom = Number(amount);
  const willRefund = mode === "full" ? left : mode === "less-fee" ? lessFee : custom > 0 ? custom : 0;

  const submit = async () => {
    setError("");
    if (!reason.trim()) return setError("Say why — the buyer sees this in their email.");
    if (mode === "custom" && !(custom > 0)) return setError("Enter the amount to refund.");
    if (mode === "custom" && custom > left + 0.001) return setError(`That’s more than is left to refund (${money(left, currency)}).`);
    if (willRefund <= 0) return setError("There’s nothing left to refund with that choice.");
    if (direct && !window.confirm(`Refund ${money(willRefund, currency)} to ${order.buyerName || "the buyer"} now? This can’t be undone.`)) return;
    setBusy(true);
    try {
      const r = await refundOrganizerOrder({ orderId: order.id, mode, amount: mode === "custom" ? custom : undefined, cancel, reason: reason.trim() }, toolOrgId);
      notify(
        r.requested
          ? "Refund request sent to the Jazba team — we’ll email you when it’s done."
          : `Refunded ${money(r.result?.refunded || willRefund, r.result?.currency || currency)}${r.result?.cancelled ? " and cancelled the tickets" : ""}.`,
      );
      await reload();
      onClose();
    } catch (err: any) {
      setError(err?.message || "That didn’t work. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const option = (value: OrgRefundInput["mode"], title: string, sub: string) => (
    <label className={`flex items-start gap-3 p-3 border cursor-pointer ${mode === value ? "border-black bg-[#fffbd6]" : "border-[#e4e4e4] hover:border-black"}`}>
      <input type="radio" name="refund-mode" className="mt-1 accent-black" checked={mode === value} onChange={() => setMode(value)} />
      <span className="text-sm">
        <span className="font-bold block">{title}</span>
        <span className="text-xs text-[#666]">{sub}</span>
      </span>
    </label>
  );

  return (
    <Drawer
      open
      onClose={onClose}
      eyebrow={direct ? "Refund" : "Ask for a refund"}
      title={`Order ${order.id}`}
      sub={<p className="text-sm text-[#666]">{order.buyerName || order.buyerEmail || "Buyer"} · {order.quantity} × {order.tierName}</p>}
      footer={
        <>
          <button type="button" className={btnPrimary} onClick={submit} disabled={busy}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : direct ? <RotateCcw className="w-4 h-4" /> : <Send className="w-4 h-4" />}
            {direct ? `Refund ${money(willRefund, currency)}` : "Send to Jazba for approval"}
          </button>
          <button type="button" className={btnOutline} onClick={onClose} disabled={busy}>
            Close
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-3 gap-4">
          <Detail label="Paid">{money(paid, currency)}</Detail>
          <Detail label="Refunded">{refunded > 0 ? money(refunded, currency) : "Nothing yet"}</Detail>
          <Detail label="Left">{money(left, currency)}</Detail>
        </div>

        <div className="space-y-2">
          <span className={labelCls}>How much</span>
          {option("full", `Everything left — ${money(left, currency)}`, "For a cancelled event, or a cancellation within 24 hours of booking.")}
          {option("less-fee", `Less the 10% admin fee — ${money(lessFee, currency)}`, "For a cancellation more than 24 hours after booking, as the refund policy says.")}
          {option("custom", "Another amount", "A part refund, e.g. a goodwill gesture.")}
          {mode === "custom" && (
            <input
              type="number"
              min={0}
              step="0.01"
              inputMode="decimal"
              className={inputCls}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={`Amount in ${currency}`}
              aria-label={`Amount in ${currency}`}
            />
          )}
        </div>

        <label className="flex items-start gap-2.5 text-sm cursor-pointer">
          <input type="checkbox" className="w-4 h-4 mt-0.5 accent-black" checked={cancel} onChange={(e) => setCancel(e.target.checked)} />
          <span>
            <span className="font-bold block">Cancel the tickets</span>
            <span className="text-xs text-[#666]">Their QR codes stop working at the door, and the places go back on sale. Untick for a goodwill part refund.</span>
          </span>
        </label>

        <div>
          <label className={labelCls} htmlFor="refund-reason">
            Reason *
          </label>
          <textarea
            id="refund-reason"
            rows={3}
            className={inputCls}
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Can no longer attend — asked within 24 hours"
          />
          <p className="text-[11px] text-[#8a8a8a] mt-1">The buyer sees this in the email we send them.</p>
        </div>

        <p className="text-xs text-[#666] leading-relaxed bg-[#f7f7f7] px-3 py-2.5">
          {direct
            ? "The money goes back to the buyer’s card straight away (it shows on their statement in 5–10 working days) and comes out of your takings for this event. It’s recorded in your Activity page."
            : "The Jazba team checks the request and makes the refund, usually within a day. The money comes out of your takings for this event."}
        </p>
        {error && <p className="text-sm font-bold text-[#7a2f2f] bg-[#f7ecec] px-3 py-2">{error}</p>}
      </div>
    </Drawer>
  );
}
