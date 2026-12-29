import React, { useEffect, useMemo, useState } from "react";
import { Copy, Loader2, Plus, Tag, Trash2 } from "lucide-react";
import { EventItem, getAvailableTiers, offLabel } from "../../../types";
import {
  PROMO_RE, createPromoCode, deletePromoCode, listPromoCodes, setPromoCodeActive, updatePromoCode, type PromoCodeDoc,
} from "../../../services/organizerToolsService";
import {
  Badge, DataTable, Drawer, EmptyRow, Field, PageHeader, Switch, btnOutline, btnPrimary, fmtDate, inputCls, tdCls, thCls,
} from "../../admin/ui";
import { useOrg } from "../OrganizerContext";
import { Hint } from "../orgUi";

const toLocalInput = (iso: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : "");

function codeState(c: PromoCodeDoc): { label: string; tone: "positive" | "neutral" | "warning" | "negative" } {
  const now = Date.now();
  if (!c.active) return { label: "Paused", tone: "neutral" };
  if (c.endsAt && Date.parse(c.endsAt) <= now) return { label: "Expired", tone: "negative" };
  if (c.startsAt && Date.parse(c.startsAt) > now) return { label: "Scheduled", tone: "warning" };
  if (c.maxUses > 0 && c.uses >= c.maxUses) return { label: "Used up", tone: "negative" };
  if ((c.maxTickets || 0) > 0 && (c.ticketsUsed || 0) >= (c.maxTickets || 0)) return { label: "Used up", tone: "negative" };
  return { label: "Active", tone: "positive" };
}

type Currency = "GBP" | "PKR" | "USD";

interface Draft {
  code: string;
  kind: "percent" | "amount";
  percentOff: string;
  amountOff: string;
  currency: Currency;
  eventIds: string[];
  tiers: string[];
  maxUses: string;
  maxTickets: string;
  maxPerOrder: string;
  startsAt: string;
  endsAt: string;
  label: string;
}

const BLANK: Draft = {
  code: "",
  kind: "percent",
  percentOff: "10",
  amountOff: "",
  currency: "GBP",
  eventIds: [],
  tiers: [],
  maxUses: "",
  maxTickets: "",
  maxPerOrder: "",
  startsAt: "",
  endsAt: "",
  label: "",
};

/** "No limit" when empty; otherwise a whole number within the range, or NaN. */
const limitOf = (v: string, max: number) => {
  if (!v.trim()) return 0;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= max ? n : NaN;
};

/** Discount codes for the organiser's own events — checked by the payment
 *  server, so they only ever work on this organiser's events. `eventId` shows one
 *  event's codes, inside its Marketing page. */
export default function OrgPromoCodesPage({ eventId }: { eventId?: string }) {
  const { orgUid, toolOrgId, events, notify, fail } = useOrg();
  const [codes, setCodes] = useState<PromoCodeDoc[] | null>(null);
  const [editing, setEditing] = useState<{ draft: Draft; existing?: PromoCodeDoc } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = () =>
    listPromoCodes(orgUid)
      .then(setCodes)
      .catch(() => {
        setCodes([]);
        fail("Couldn’t load your discount codes.");
      });
  useEffect(() => {
    void load();
  }, [orgUid]);

  // Ticket types across the chosen events (or all events), by id.
  const tierChoices = useMemo(() => {
    const pick = editing?.draft.eventIds.length ? events.filter((e) => editing.draft.eventIds.includes(e.id)) : events;
    const m = new Map<string, string>();
    for (const e of pick) for (const t of getAvailableTiers(e as EventItem)) if (!m.has(t.tier)) m.set(t.tier, t.name);
    return [...m.entries()];
  }, [events, editing?.draft.eventIds]);

  const titleOf = (id: string) => events.find((e) => e.id === id)?.title || "Removed event";

  const open = (c?: PromoCodeDoc) => {
    setError("");
    setEditing(
      c
        ? {
            existing: c,
            draft: {
              code: c.code,
              kind: c.off ? "amount" : "percent",
              percentOff: c.off ? "10" : String(c.percentOff),
              amountOff: c.off ? String(c.off.value) : "",
              currency: c.off?.currency || BLANK.currency,
              eventIds: c.eventIds || [],
              tiers: c.tiers || [],
              maxUses: c.maxUses ? String(c.maxUses) : "",
              maxTickets: c.maxTickets ? String(c.maxTickets) : "",
              maxPerOrder: c.maxPerOrder ? String(c.maxPerOrder) : "",
              startsAt: toLocalInput(c.startsAt),
              endsAt: toLocalInput(c.endsAt),
              label: c.label || "",
            },
          }
        : {
            draft: {
              ...BLANK,
              eventIds: eventId ? [eventId] : [],
              // Events priced in pounds suggest pounds; otherwise rupees.
              currency: events.some((e: any) => e.priceCurrency === "GBP") ? "GBP" : "PKR",
            },
          },
    );
  };

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setEditing((e) => (e ? { ...e, draft: { ...e.draft, [k]: v } } : e));
  const toggleIn = (k: "eventIds" | "tiers", id: string) =>
    setEditing((e) => {
      if (!e) return e;
      const list = e.draft[k];
      return { ...e, draft: { ...e.draft, [k]: list.includes(id) ? list.filter((x) => x !== id) : [...list, id] } };
    });

  const save = async () => {
    if (!editing) return;
    const d = editing.draft;
    const code = d.code.trim().toUpperCase();
    const pct = Number(d.percentOff);
    const amount = Math.round(Number(d.amountOff) * 100) / 100;
    const max = limitOf(d.maxUses, 100000);
    const maxTickets = limitOf(d.maxTickets, 100000);
    const maxPerOrder = limitOf(d.maxPerOrder, 10);
    setError("");
    if (!PROMO_RE.test(code)) return setError("Codes are 3–24 letters and numbers, no spaces.");
    if (d.kind === "percent" && !(Number.isInteger(pct) && pct >= 1 && pct <= 100)) return setError("The discount must be a whole number between 1% and 100%.");
    if (d.kind === "amount" && !(amount > 0 && amount <= 1000000)) return setError("Enter the amount to take off each ticket.");
    if (Number.isNaN(max)) return setError("The order limit must be a whole number (leave empty for no limit).");
    if (Number.isNaN(maxTickets)) return setError("The ticket limit must be a whole number (leave empty for no limit).");
    if (Number.isNaN(maxPerOrder)) return setError("Tickets per order must be a whole number from 1 to 10 (leave empty for no limit).");
    if (d.startsAt && d.endsAt && fromLocalInput(d.endsAt) <= fromLocalInput(d.startsAt)) return setError("The end must be after the start.");
    const off = d.kind === "amount" ? { type: "amount" as const, value: amount, currency: d.currency } : null;
    const payload = {
      off,
      percentOff: d.kind === "percent" ? pct : 0,
      eventIds: d.eventIds,
      tiers: d.tiers,
      maxUses: max,
      maxTickets,
      maxPerOrder,
      startsAt: fromLocalInput(d.startsAt),
      endsAt: fromLocalInput(d.endsAt),
      label: d.label.trim().slice(0, 80),
    };
    setSaving(true);
    try {
      if (editing.existing) {
        await updatePromoCode(editing.existing.code, payload, toolOrgId);
        notify(`${code} updated.`);
      } else {
        await createPromoCode(code, payload, toolOrgId);
        notify(`${code} is live — share it with your fans.`);
      }
      setEditing(null);
      await load();
    } catch (err: any) {
      setError(err?.message === "taken" ? `${code} is already taken — choose another code.` : err?.message || "Couldn’t save the code. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (c: PromoCodeDoc) => {
    try {
      await setPromoCodeActive(c.code, !c.active, toolOrgId);
      await load();
    } catch (err: any) {
      fail(err?.message || "Couldn’t change the code.");
    }
  };

  const remove = async (c: PromoCodeDoc) => {
    if (!window.confirm(`Delete ${c.code}? Anyone who has it won’t be able to use it.`)) return;
    try {
      await deletePromoCode(c.code, toolOrgId);
      notify(`${c.code} deleted.`);
      await load();
    } catch (err: any) {
      fail(err?.message || "Couldn’t delete the code.");
    }
  };

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      notify(`${code} copied.`);
    } catch {
      /* select it manually */
    }
  };

  const shown = (codes || []).filter((c) => !eventId || !c.eventIds?.length || c.eventIds.includes(eventId));
  const newCode = (
    <button type="button" className={eventId ? btnOutline : `${btnPrimary} h-12 px-5 !text-sm`} onClick={() => open()}>
      <Plus className="w-4 h-4" /> New code
    </button>
  );

  return (
    <div>
      {eventId ? (
        <div className="flex items-center justify-between gap-4 mb-3">
          <h2 className="font-display font-bold text-xl">Discount codes</h2>
          {newCode}
        </div>
      ) : (
      <PageHeader
        title="Discount codes"
        sub="Give fans, sponsors or groups a percentage or an amount off. Buyers type the code on your event page or at checkout."
        actions={newCode}
      />
      )}

      <div className="bg-white border border-[#e4e4e4]">
        <DataTable
          head={
            <>
              <th className={thCls}>Code</th>
              <th className={thCls}>Discount</th>
              <th className={thCls}>Works on</th>
              <th className={thCls}>Used</th>
              <th className={thCls}>Ends</th>
              <th className={thCls}>Status</th>
              <th className={thCls}>On</th>
              <th className={thCls}></th>
            </>
          }
        >
          {codes === null && (
            <tr>
              <td colSpan={8} className="py-10 text-center">
                <Loader2 className="w-5 h-5 animate-spin mx-auto text-[#8a8a8a]" />
              </td>
            </tr>
          )}
          {shown.map((c) => {
            const st = codeState(c);
            return (
              <tr key={c.code} className="hover:bg-[#fafafa]">
                <td className={tdCls}>
                  <button type="button" className="font-mono font-bold text-sm flex items-center gap-1.5 cursor-pointer" onClick={() => copy(c.code)} title="Copy code">
                    {c.code} <Copy className="w-3 h-3 text-[#8a8a8a]" />
                  </button>
                  {c.label && <p className="text-[11px] text-[#8a8a8a]">{c.label}</p>}
                </td>
                <td className={`${tdCls} font-bold whitespace-nowrap`}>
                  {c.off ? `${offLabel(c.off)} off each` : `${c.percentOff}% off`}
                  {(c.maxPerOrder || 0) > 0 && <span className="block text-[11px] font-medium text-[#8a8a8a]">Up to {c.maxPerOrder} per order</span>}
                </td>
                <td className={`${tdCls} text-xs max-w-[240px]`}>
                  {c.eventIds?.length ? c.eventIds.map(titleOf).join(", ") : "All your events"}
                  {c.tiers?.length ? <span className="block text-[#8a8a8a]">Only: {c.tiers.join(", ")}</span> : null}
                </td>
                <td className={`${tdCls} whitespace-nowrap`}>
                  {c.uses} order{c.uses === 1 ? "" : "s"}
                  {c.maxUses ? <span className="text-[#8a8a8a]"> / {c.maxUses}</span> : ""}
                  <span className="block text-[11px] text-[#8a8a8a]">
                    {c.ticketsUsed || 0} ticket{c.ticketsUsed === 1 ? "" : "s"}
                    {c.maxTickets ? ` / ${c.maxTickets}` : ""}
                  </span>
                </td>
                <td className={`${tdCls} whitespace-nowrap text-xs`}>{c.endsAt ? fmtDate(c.endsAt) : "No end"}</td>
                <td className={tdCls}>
                  <Badge tone={st.tone}>{st.label}</Badge>
                </td>
                <td className={tdCls}>
                  <Switch checked={c.active} onChange={() => toggleActive(c)} label={c.active ? "Pause code" : "Turn code on"} />
                </td>
                <td className={`${tdCls} whitespace-nowrap text-right`}>
                  <button type="button" className={btnOutline} onClick={() => open(c)}>
                    Edit
                  </button>
                  <button type="button" className="ml-1 p-2 text-[#7a2f2f] hover:bg-[#f7ecec] cursor-pointer" onClick={() => remove(c)} title="Delete code">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            );
          })}
          {codes && shown.length === 0 && (
            <EmptyRow
              colSpan={8}
              title="No discount codes yet"
              sub="Create one for early birds, groups, sponsors or your mailing list."
              action={
                <button type="button" className={btnPrimary} onClick={() => open()}>
                  <Tag className="w-4 h-4" /> Create a code
                </button>
              }
            />
          )}
        </DataTable>
      </div>

      <Drawer
        open={!!editing}
        onClose={() => setEditing(null)}
        eyebrow={editing?.existing ? "Edit code" : "New code"}
        title={editing?.existing ? editing.existing.code : "Create a discount code"}
        footer={
          <>
            <button type="button" className={btnPrimary} disabled={saving} onClick={save}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null} {editing?.existing ? "Save changes" : "Create code"}
            </button>
            <button type="button" className={btnOutline} onClick={() => setEditing(null)}>
              Cancel
            </button>
          </>
        }
      >
        {editing && (
          <div className="space-y-5 text-sm">
            {error && <p className="text-sm font-bold text-[#7a2f2f] bg-[#f7ecec] px-3 py-2">{error}</p>}
            <div className="grid grid-cols-2 gap-4">
              <Field label="Code *">
                <input
                  className={`${inputCls} font-mono uppercase`}
                  value={editing.draft.code}
                  disabled={!!editing.existing}
                  maxLength={24}
                  onChange={(e) => set("code", e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                  placeholder="EARLYBIRD"
                />
              </Field>
              <Field label="Discount *">
                <div className="flex">
                  <select
                    className="border border-[#e4e4e4] border-r-0 bg-white px-2 text-sm font-bold cursor-pointer outline-none"
                    value={editing.draft.kind === "percent" ? "percent" : editing.draft.currency}
                    onChange={(e) =>
                      e.target.value === "percent"
                        ? set("kind", "percent")
                        : setEditing((x) => (x ? { ...x, draft: { ...x.draft, kind: "amount", currency: e.target.value as Currency } } : x))
                    }
                    aria-label="Discount type"
                  >
                    <option value="percent">%</option>
                    <option value="GBP">£</option>
                    <option value="PKR">Rs</option>
                    <option value="USD">$</option>
                  </select>
                  {editing.draft.kind === "percent" ? (
                    <input type="number" min={1} max={100} step={1} className={inputCls} value={editing.draft.percentOff} onChange={(e) => set("percentOff", e.target.value)} aria-label="Percent off" />
                  ) : (
                    <input type="number" min={0} step="0.01" className={inputCls} value={editing.draft.amountOff} onChange={(e) => set("amountOff", e.target.value)} placeholder="Off each ticket" aria-label="Amount off each ticket" />
                  )}
                </div>
              </Field>
            </div>
            {editing.draft.kind === "amount" && (
              <Hint>Taken off each ticket, never below zero. On events priced in another currency it’s converted at Jazba’s fixed rates.</Hint>
            )}
            <Field label="Label (just for you)">
              <input className={inputCls} value={editing.draft.label} onChange={(e) => set("label", e.target.value)} placeholder="e.g. Instagram followers" />
            </Field>

            <div>
              <span className="text-[11px] font-bold text-[#666] block mb-2">Which events</span>
              <label className="flex items-center gap-2 py-1.5 font-bold cursor-pointer">
                <input type="checkbox" checked={!editing.draft.eventIds.length} onChange={() => set("eventIds", [])} className="w-4 h-4" />
                All my events (including future ones)
              </label>
              <div className="max-h-44 overflow-y-auto border border-[#e4e4e4] divide-y divide-[#f2f2f2] mt-1">
                {events.map((e) => (
                  <label key={e.id} className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-[#fafafa]">
                    <input type="checkbox" checked={editing.draft.eventIds.includes(e.id)} onChange={() => toggleIn("eventIds", e.id)} className="w-4 h-4" />
                    <span className="truncate">{e.title}</span>
                  </label>
                ))}
              </div>
            </div>

            {tierChoices.length > 0 && (
              <div>
                <span className="text-[11px] font-bold text-[#666] block mb-2">Which ticket types</span>
                <label className="flex items-center gap-2 py-1.5 font-bold cursor-pointer">
                  <input type="checkbox" checked={!editing.draft.tiers.length} onChange={() => set("tiers", [])} className="w-4 h-4" />
                  All ticket types
                </label>
                <div className="flex flex-wrap gap-2 mt-1">
                  {tierChoices.map(([id, name]) => (
                    <label key={id} className={`flex items-center gap-2 px-3 py-2 border cursor-pointer ${editing.draft.tiers.includes(id) ? "border-black bg-[#fffbd6]" : "border-[#e4e4e4]"}`}>
                      <input type="checkbox" checked={editing.draft.tiers.includes(id)} onChange={() => toggleIn("tiers", id)} className="w-4 h-4" />
                      {name}
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="Orders (limit)">
                <input type="number" min={0} className={inputCls} value={editing.draft.maxUses} onChange={(e) => set("maxUses", e.target.value)} placeholder="No limit" />
              </Field>
              <Field label="Discounted tickets (limit)">
                <input type="number" min={0} className={inputCls} value={editing.draft.maxTickets} onChange={(e) => set("maxTickets", e.target.value)} placeholder="No limit" />
              </Field>
              <Field label="Tickets per order (limit)">
                <input type="number" min={1} max={10} className={inputCls} value={editing.draft.maxPerOrder} onChange={(e) => set("maxPerOrder", e.target.value)} placeholder="No limit" />
              </Field>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Starts">
                <input type="datetime-local" className={inputCls} value={editing.draft.startsAt} onChange={(e) => set("startsAt", e.target.value)} />
              </Field>
              <Field label="Ends">
                <input type="datetime-local" className={inputCls} value={editing.draft.endsAt} onChange={(e) => set("endsAt", e.target.value)} />
              </Field>
            </div>
            <Hint>
              Example: 20 discounted tickets, up to 2 per order, for a sponsor. Codes can’t be combined with each other or with a sale — the bigger
              discount applies. Times are in your timezone.
            </Hint>
          </div>
        )}
      </Drawer>
    </div>
  );
}
