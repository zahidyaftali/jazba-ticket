import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Loader2, PlusCircle, Tag, Trash2 } from "lucide-react";
import { PROMO_CODES, promoForEvent, offLabel, offRate, type PromoCode, type PromoCurrency, type PromoOff, type TicketOption } from "../../../types";
import { MIN_TICKET_USD } from "../../../seedLiveEvents";
import {
  createEventPromo, deleteEventPromo, listEventPromos, setEventPromoActive, updateEventPromo,
  type EventPromo, type EventPromoInput, type EventPromoList,
} from "../../../services/adminPromosService";
import { Badge, Drawer, EditorPanel, Field, Switch, addRowBtnCls, btnOutline, btnPrimary, fmtDateTime, fromUsd, inputCls, labelCls, money, type Tone } from "../ui";
import { useAdmin } from "../AdminContext";

// Promo codes on an event's edit page: as many as you like, each a percentage
// or an amount off, the same on every package or different per package. They
// save straight away (POST /api/admin-promos), separately from the event.

const CODE_RE = /^[A-Z0-9]{3,24}$/;

type Unit = "%" | PromoCurrency;
const UNITS: { id: Unit; label: string }[] = [
  { id: "%", label: "% off" },
  { id: "PKR", label: "PKR off" },
  { id: "GBP", label: "£ off" },
  { id: "USD", label: "$ off" },
];

interface OffDraft {
  value: string;
  unit: Unit;
}

interface Draft {
  code: string;
  label: string;
  /** "same" = one discount on every package, "each" = one per package. */
  mode: "same" | "each";
  same: OffDraft;
  /** By package id; an empty value leaves the package out. */
  each: Record<string, OffDraft>;
  maxUses: string;
  startsAt: string;
  endsAt: string;
}

const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  if (!iso || isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const draftOff = (off: PromoOff): OffDraft => ({ value: String(off.value), unit: off.type === "percent" ? "%" : off.currency });

/** A typed discount, or what's wrong with it. */
function readOff(d: OffDraft): PromoOff | string {
  const value = Number(d.value);
  if (d.unit === "%") return Number.isInteger(value) && value >= 1 && value <= 99 ? { type: "percent", value } : "A percentage must be a whole number from 1 to 99.";
  return value > 0 ? { type: "amount", value, currency: d.unit } : "The amount off must be more than zero.";
}

function codeState(c: EventPromo): { label: string; tone: Tone } {
  const now = Date.now();
  if (!c.active) return { label: "Off", tone: "neutral" };
  if (c.endsAt && Date.parse(c.endsAt) <= now) return { label: "Expired", tone: "negative" };
  if (c.startsAt && Date.parse(c.startsAt) > now) return { label: "Scheduled", tone: "warning" };
  if (c.maxUses > 0 && c.uses >= c.maxUses) return { label: "Used up", tone: "negative" };
  return { label: "Active", tone: "positive" };
}

/** A code written into the site's own code, in words. */
function builtInSummary(promo: PromoCode, nameOf: (id: string) => string): string {
  const pkr = (n: number) => offLabel({ type: "amount", value: n, currency: "PKR" });
  if (promo.pkrOffByTier) return Object.entries(promo.pkrOffByTier).map(([id, n]) => `${nameOf(id)}: ${pkr(n)} off`).join(" · ");
  const off = promo.pkrOff ? pkr(promo.pkrOff) : `${Math.round(promo.rate * 100)}%`;
  return `${off} off ${promo.tiers ? promo.tiers.map(nameOf).join(", ") : "every package"}`;
}

const hintCls = "text-[11px] text-[#8a8a8a] font-medium";

export function EventPromoCodesPanel({
  eventId,
  packages,
  currency,
  unsavedPackages,
}: {
  /** Undefined while the event is being created. */
  eventId?: string;
  /** The event's packages as saved. */
  packages: TicketOption[];
  /** The currency the event's prices are in. */
  currency: string;
  /** Packages were changed on this page but not saved yet. */
  unsavedPackages: boolean;
}) {
  const { notify, fail } = useAdmin();
  const [list, setList] = useState<EventPromoList | null>(null);
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState<{ draft: Draft; isNew: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!eventId) return;
    let off = false;
    listEventPromos(eventId)
      .then((l) => !off && setList(l))
      .catch((err) => !off && setLoadError(err.message));
    return () => {
      off = true;
    };
  }, [eventId]);

  const nameOf = (id: string) => packages.find((p) => p.id === id)?.name || "Removed package";
  const inPackageOrder = (offs: Record<string, PromoOff>) => {
    const at = (id: string) => (packages.findIndex((p) => p.id === id) + 1 || packages.length + 1);
    return Object.entries<PromoOff>(offs).sort(([a], [b]) => at(a) - at(b));
  };
  const price = (usd: number) => money(fromUsd(usd, currency), currency);

  const open = (c?: EventPromo) => {
    setError("");
    const unit: Unit = currency === "PKR" || currency === "GBP" || currency === "USD" ? currency : "%";
    setEditing({
      isNew: !c,
      draft: {
        code: c?.code || "",
        label: c?.label || "",
        mode: c?.offByTier ? "each" : "same",
        same: c?.off ? draftOff(c.off) : { value: "", unit: "%" },
        each: Object.fromEntries(packages.map((p) => [p.id, c?.offByTier?.[p.id] ? draftOff(c.offByTier[p.id]) : { value: "", unit }])),
        maxUses: c?.maxUses ? String(c.maxUses) : "",
        startsAt: toLocalInput(c?.startsAt || ""),
        endsAt: toLocalInput(c?.endsAt || ""),
      },
    });
  };
  const set = (patch: Partial<Draft>) => setEditing((e) => (e ? { ...e, draft: { ...e.draft, ...patch } } : e));

  /** The code as it will be saved, or what's wrong with it. */
  const readDraft = (d: Draft): EventPromoInput | string => {
    const code = d.code.trim().toUpperCase();
    if (!CODE_RE.test(code)) return "Codes are 3–24 letters and numbers, no spaces.";
    if (editing?.isNew && PROMO_CODES.has(code)) return `${code} is already built into the site. Choose another code.`;

    let off: PromoOff | null = null;
    let offByTier: Record<string, PromoOff> | null = null;
    if (d.mode === "same") {
      const read = readOff(d.same);
      if (typeof read === "string") return read;
      off = read;
    } else {
      offByTier = {};
      for (const p of packages) {
        const row = d.each[p.id];
        if (!row?.value.trim()) continue;
        const read = readOff(row);
        if (typeof read === "string") return `${p.name}: ${read}`;
        offByTier[p.id] = read;
      }
      if (!Object.keys(offByTier).length) return "Give at least one package a discount.";
    }
    for (const p of packages) {
      const taken = off || offByTier?.[p.id];
      if (taken && p.price * (1 - offRate(taken, p.price)) < MIN_TICKET_USD) {
        return `${offLabel(taken)} off leaves ${p.name} (${price(p.price)}) under ${price(MIN_TICKET_USD)}, the least checkout can charge. For free tickets, use Issue a ticket.`;
      }
    }

    const maxUses = d.maxUses.trim() ? Number(d.maxUses) : 0;
    if (!Number.isInteger(maxUses) || maxUses < 0 || maxUses > 100000) return "The use limit must be a whole number (leave it empty for no limit).";
    const startsAt = d.startsAt ? new Date(d.startsAt).toISOString() : "";
    const endsAt = d.endsAt ? new Date(d.endsAt).toISOString() : "";
    if (startsAt && endsAt && endsAt <= startsAt) return "The end must be after the start.";
    return { code, label: d.label.trim(), off, offByTier, maxUses, startsAt, endsAt };
  };

  const save = async () => {
    if (!editing || !eventId || busy) return;
    const promo = readDraft(editing.draft);
    if (typeof promo === "string") return setError(promo);
    setError("");
    setBusy(true);
    try {
      setList(await (editing.isNew ? createEventPromo : updateEventPromo)(eventId, promo));
      notify(editing.isNew ? `${promo.code} added.` : `${promo.code} updated.`);
      setEditing(null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const act = async (run: () => Promise<EventPromoList>, done = "") => {
    setBusy(true);
    try {
      setList(await run());
      if (done) notify(done);
    } catch (err: any) {
      fail(err.message);
    } finally {
      setBusy(false);
    }
  };

  const copy = (code: string) =>
    navigator.clipboard.writeText(code).then(
      () => notify(`${code} copied.`),
      () => undefined, // the code is on screen to select by hand
    );

  const builtIn = eventId ? [...PROMO_CODES.keys()].flatMap((code) => { const promo = promoForEvent(code, eventId); return promo ? [{ code, promo }] : []; }) : [];
  const canAdd = !!eventId && packages.length > 0 && !!list;

  return (
    <EditorPanel
      title="Promo codes"
      sub="Add as many as you like: a percentage or an amount off, the same on every package or different for each. Codes save straight away."
      action={
        canAdd && (
          <button type="button" onClick={() => open()} className={addRowBtnCls}>
            <PlusCircle className="w-3.5 h-3.5" /> Add promo code
          </button>
        )
      }
    >
      {!eventId && <p className={hintCls}>Create the event first, then add its promo codes here.</p>}
      {eventId && packages.length === 0 && <p className={hintCls}>Add a ticket package and save the event first.</p>}
      {loadError && <p className="text-sm font-bold text-[#7a2f2f] bg-[#f7ecec] px-3 py-2">{loadError}</p>}
      {eventId && !list && !loadError && <Loader2 className="w-4 h-4 animate-spin text-[#8a8a8a]" />}

      {list && list.codes.length > 0 && (
        <ul className="border border-[#e4e4e4] divide-y divide-[#f2f2f2]">
          {list.codes.map((c) => {
            const state = codeState(c);
            return (
              <li key={c.code} className="px-3 py-3 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-60">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button type="button" onClick={() => copy(c.code)} className="font-mono font-bold text-sm flex items-center gap-1.5 cursor-pointer" title="Copy code">
                      {c.code} <Copy className="w-3 h-3 text-[#8a8a8a]" />
                    </button>
                    <Badge tone={state.tone}>{state.label}</Badge>
                    {c.label && <span className="text-[11px] text-[#8a8a8a]">{c.label}</span>}
                  </div>
                  {c.off && <p className="text-xs font-bold mt-1.5">{offLabel(c.off)} off every package</p>}
                  {c.offByTier &&
                    inPackageOrder(c.offByTier).map(([id, off]) => (
                      <p key={id} className="text-xs mt-1">
                        <span className="font-bold">{offLabel(off)} off</span> {nameOf(id)}
                      </p>
                    ))}
                  <p className={`${hintCls} mt-1.5`}>
                    {[
                      c.maxUses ? `Used ${c.uses} of ${c.maxUses}` : `Used ${c.uses} time${c.uses === 1 ? "" : "s"}`,
                      c.startsAt && Date.parse(c.startsAt) > Date.now() ? `starts ${fmtDateTime(c.startsAt)}` : "",
                      c.endsAt ? `ends ${fmtDateTime(c.endsAt)}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Switch checked={c.active} onChange={() => !busy && act(() => setEventPromoActive(eventId!, c.code, !c.active))} label={c.active ? "Turn code off" : "Turn code on"} />
                  <button type="button" className={`${btnOutline} !py-1.5 !px-3`} disabled={busy} onClick={() => open(c)}>
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => window.confirm(`Delete ${c.code}? Nobody will be able to use it.`) && act(() => deleteEventPromo(eventId!, c.code), `${c.code} deleted.`)}
                    className="p-2 text-[#7a2f2f] hover:bg-[#f7ecec] cursor-pointer"
                    title="Delete code"
                    aria-label={`Delete ${c.code}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {canAdd && list.codes.length === 0 && (
        <p className={`${hintCls} flex items-center gap-1.5`}>
          <Tag className="w-3.5 h-3.5" /> No codes added here yet.
        </p>
      )}

      {(builtIn.length > 0 || !!list?.organizerCodes.length) && (
        <div className="text-[11px] text-[#666] space-y-1 border-t border-[#f2f2f2] pt-3">
          <p className="font-bold">Other codes that work on this event (not editable here)</p>
          {builtIn.map(({ code, promo }) => (
            <p key={code}>
              <span className="font-mono font-bold text-black">{code}</span> {builtInSummary(promo, nameOf)} (built into the site)
            </p>
          ))}
          {list?.organizerCodes.map((c) => (
            <p key={c.code}>
              <span className="font-mono font-bold text-black">{c.code}</span> {c.percentOff}% off {c.tiers.length ? c.tiers.map(nameOf).join(", ") : "every package"} (organiser’s code{c.active ? "" : ", paused"})
            </p>
          ))}
        </div>
      )}

      {/* Outside the page's event form, so Enter in here never saves the event. */}
      {createPortal(
        <Drawer
          open={!!editing}
          onClose={() => setEditing(null)}
          eyebrow={editing?.isNew ? "New promo code" : "Edit promo code"}
          title={editing?.draft.code || "Promo code"}
          footer={
            <>
              <button type="button" className={btnPrimary} disabled={busy} onClick={save}>
                {busy && <Loader2 className="w-4 h-4 animate-spin" />} {editing?.isNew ? "Add code" : "Save code"}
              </button>
              <button type="button" className={btnOutline} onClick={() => setEditing(null)}>
                Cancel
              </button>
            </>
          }
        >
          {editing && (
            <div className="space-y-5 text-sm">
              {error && <p role="alert" className="text-sm font-bold text-[#7a2f2f] bg-[#f7ecec] px-3 py-2">{error}</p>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Code *">
                  <input
                    aria-label="Code"
                    className={`${inputCls} font-mono uppercase disabled:opacity-60`}
                    value={editing.draft.code}
                    disabled={!editing.isNew}
                    maxLength={24}
                    onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })}
                    placeholder="EARLYBIRD"
                  />
                </Field>
                <Field label="Label (only admins see it)">
                  <input aria-label="Label" className={inputCls} value={editing.draft.label} maxLength={80} onChange={(e) => set({ label: e.target.value })} placeholder="e.g. Instagram" />
                </Field>
              </div>

              <div>
                <span className={labelCls}>Discount *</span>
                <div className="grid grid-cols-2 border border-black" role="radiogroup" aria-label="Discount">
                  {[
                    { id: "same" as const, label: "Same on every package" },
                    { id: "each" as const, label: "Different per package" },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={editing.draft.mode === m.id}
                      onClick={() => set({ mode: m.id })}
                      className={`px-3 py-2.5 text-xs font-bold cursor-pointer ${editing.draft.mode === m.id ? "bg-black text-white" : "bg-white text-black hover:bg-[#f7f7f7]"}`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {editing.draft.mode === "same" && (
                <OffInput label="Discount on every package" value={editing.draft.same} onChange={(same) => set({ same })} />
              )}

              <div className="border border-[#e4e4e4] divide-y divide-[#f2f2f2]">
                {packages.map((p) => {
                  const each = editing.draft.mode === "each";
                  const row = each ? editing.draft.each[p.id] : editing.draft.same;
                  const off = row.value.trim() ? readOff(row) : null;
                  const now = off && typeof off !== "string" ? p.price * (1 - offRate(off, p.price)) : null;
                  return (
                    <div key={p.id} className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                      <div className="min-w-0 flex-1 basis-40">
                        <p className="font-bold text-xs">{p.name}</p>
                        <p className="text-[11px] text-[#666] mt-0.5">
                          {now === null ? price(p.price) : <><s>{price(p.price)}</s> <span className="font-bold text-black">{price(now)}</span></>}
                          {each && !row.value.trim() && " · code doesn’t work on this package"}
                        </p>
                      </div>
                      {each && <OffInput label={`Discount on ${p.name}`} value={row} onChange={(v) => set({ each: { ...editing.draft.each, [p.id]: v } })} />}
                    </div>
                  );
                })}
              </div>
              <p className={hintCls}>
                {editing.draft.mode === "same"
                  ? "Amounts come off each ticket. Packages you add later get this discount too."
                  : "Amounts come off each ticket. Leave a package empty to keep the code off it."}
                {unsavedPackages && " Package changes you haven’t saved don’t show here yet."}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Field label="Use limit">
                  <input aria-label="Use limit" type="number" min={0} className={inputCls} value={editing.draft.maxUses} onChange={(e) => set({ maxUses: e.target.value })} placeholder="No limit" />
                </Field>
                <Field label="Starts">
                  <input aria-label="Starts" type="datetime-local" className={inputCls} value={editing.draft.startsAt} onChange={(e) => set({ startsAt: e.target.value })} />
                </Field>
                <Field label="Ends">
                  <input aria-label="Ends" type="datetime-local" className={inputCls} value={editing.draft.endsAt} onChange={(e) => set({ endsAt: e.target.value })} />
                </Field>
              </div>
              <p className={hintCls}>
                Each paid card order counts as one use; Easypaisa orders aren’t counted. A code doesn’t add to a sale: the bigger discount applies.
              </p>
            </div>
          )}
        </Drawer>,
        document.body,
      )}
    </EditorPanel>
  );
}

function OffInput({ label, value, onChange }: { label: string; value: OffDraft; onChange: (v: OffDraft) => void }) {
  return (
    <div className="flex border border-[#e4e4e4] focus-within:border-black bg-white w-52 max-w-full">
      <input
        type="number"
        min={0}
        step="any"
        aria-label={label}
        className="min-w-0 flex-1 px-2.5 py-2 text-sm font-medium outline-none bg-transparent"
        value={value.value}
        onChange={(e) => onChange({ ...value, value: e.target.value })}
        placeholder={value.unit === "%" ? "e.g. 10" : "e.g. 500"}
      />
      <select
        aria-label={`${label}: percentage or amount`}
        className="shrink-0 bg-[#f7f7f7] px-2 text-xs font-bold cursor-pointer outline-none border-l border-[#e4e4e4]"
        value={value.unit}
        onChange={(e) => onChange({ ...value, unit: e.target.value as Unit })}
      >
        {UNITS.map((u) => (
          <option key={u.id} value={u.id}>
            {u.label}
          </option>
        ))}
      </select>
    </div>
  );
}
