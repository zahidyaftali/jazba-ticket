import React, { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp, Pencil, Plus, Trash2 } from "lucide-react";
import { getAvailableTiers, type EventItem, type TicketOption } from "../../../types";
import { MIN_TICKET_USD, SEED_LIVE_EVENTS, fixedPrice } from "../../../seedLiveEvents";
import { Drawer, btnOutline, btnPrimary, fmtDateTime, fromUsd, money, toUsd } from "../ui";
import { F, editInput } from "./eventEditorUi";

// The ticket packages on an event's edit page: any number of them, each with
// its own name, price, quantity, end of sales and people per ticket. Saved as
// the event's ticketOptions, which the event page and checkout sell.

const CURRENCIES = ["PKR", "GBP", "USD"];

/** One package as typed. `saved` is the package it was loaded from: whatever
 *  isn't edited is saved back exactly as it was. */
export interface PackageRow {
  name: string;
  price: string;
  quantity: string;
  salesEnd: string;
  groupSize: string;
  note: string;
  /** The exact price (USD) behind `price`, which is rounded for display. */
  usd?: number;
  saved?: TicketOption;
}

export const blankPackage = (name = ""): PackageRow => ({ name, price: "", quantity: "", salesEnd: "", groupSize: "", note: "" });

/** The packages buyers are offered today: the event's own, else (older
 *  events) its General / VIP / Elite prices. */
export function savedPackages(event?: EventItem): TicketOption[] {
  if (!event) return [];
  const own = event.ticketOptions?.length ? event.ticketOptions : SEED_LIVE_EVENTS.find((s) => s.id === event.id)?.ticketOptions;
  // An impossibly low saved price stands for the price in code, as on the site.
  if (own?.length) return own.map((o) => ({ ...o, price: fixedPrice(event.id, Number(o.price), o.id) }));
  return getAvailableTiers(event).map((t) => ({ id: t.tier, name: t.name, note: t.note, price: t.price }));
}

/** Every ticket an event has for sale; 0 when there's no limit. */
export function ticketLimit(event?: EventItem): number {
  if (!event) return 0;
  const own = Number(event.capacity) || 0;
  if (own > 0) return own;
  const each = (event.ticketOptions || []).map((o) => Number(o.capacity) || 0);
  return each.length && each.every((n) => n > 0) ? each.reduce((a, b) => a + b, 0) : 0;
}

/** The currency an event's prices were typed in: the one saved with it, else
 *  the one in which every price is a round figure. */
export function priceCurrencyOf(event: (EventItem & { priceCurrency?: string }) | undefined, fallback: string): string {
  if (event?.priceCurrency && CURRENCIES.includes(event.priceCurrency)) return event.priceCurrency;
  const prices = savedPackages(event).map((p) => p.price);
  if (!prices.length) return fallback;
  const round = (currency: string, step: number) => prices.every((p) => Math.abs(fromUsd(p, currency) / step - Math.round(fromUsd(p, currency) / step)) < 0.001);
  if (round("USD", 0.01)) return "USD";
  if (round("PKR", 1)) return "PKR";
  return round("GBP", 0.01) ? "GBP" : "USD";
}

function priceText(usd: number, currency: string): string {
  const v = fromUsd(usd, currency);
  return v > 0 ? String(currency === "PKR" ? Math.round(v) : Math.round(v * 100) / 100) : "";
}

const toLocalInput = (iso?: string) => {
  const d = new Date(iso || "");
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function packageRows(packages: TicketOption[], currency: string): PackageRow[] {
  return packages.map((p) => ({
    name: p.name,
    price: priceText(p.price, currency),
    quantity: p.capacity ? String(p.capacity) : "",
    salesEnd: toLocalInput(p.salesEnd),
    groupSize: p.groupSize && p.groupSize > 1 ? String(p.groupSize) : "",
    note: p.note || "",
    usd: p.price,
    saved: p,
  }));
}

/** A row's price in USD: the exact one unless it was retyped. */
function rowUsd(row: PackageRow, currency: string): number {
  if (row.usd && row.price === priceText(row.usd, currency)) return row.usd;
  return toUsd(Number(row.price) || 0, currency);
}

/** The same prices shown in another currency. */
export function convertRows(rows: PackageRow[], from: string, to: string): PackageRow[] {
  return rows.map((r) => {
    const usd = rowUsd(r, from);
    return { ...r, usd, price: priceText(usd, to) };
  });
}

const isBlank = (r: PackageRow) => !r.name.trim() && !r.price.trim();

/** What's wrong with the packages as typed ("" when nothing is). */
export function packagesError(rows: PackageRow[], currency: string): string {
  for (const r of rows.filter((x) => !isBlank(x))) {
    const name = r.name.trim();
    if (!name) return "Give every package a name.";
    if (!(Number(r.price) > 0)) return `Set a price for ${name}, or remove it.`;
    if (rowUsd(r, currency) < MIN_TICKET_USD) {
      return `${name} is ${currency} ${r.price}, below the lowest price we can charge (${money(fromUsd(MIN_TICKET_USD, currency), currency)}). Check the price and the “Prices in” currency.`;
    }
  }
  return "";
}

/** "Early bird (2 people)" → "early-bird-2-people", unique among `taken`.
 *  Orders and promo codes refer to a package by this id, so a saved package
 *  keeps its id even when it's renamed. */
function newPackageId(name: string, taken: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "ticket";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** The rows as the event's ticketOptions. */
export function packagesFromRows(rows: PackageRow[], currency: string): TicketOption[] {
  const taken = new Set(rows.flatMap((r) => (r.saved ? [r.saved.id] : [])));
  return rows
    .filter((r) => !isBlank(r))
    .map((r) => {
      const { note: _n, capacity: _c, salesEnd: _s, groupSize: _g, ...kept } = r.saved || ({} as TicketOption);
      const name = r.name.trim().slice(0, 80);
      const note = r.note.trim().slice(0, 200);
      const capacity = Math.max(0, Math.round(Number(r.quantity) || 0));
      const groupSize = Math.min(20, Math.max(0, Math.round(Number(r.groupSize) || 0)));
      const salesEnd = !r.salesEnd ? "" : r.saved?.salesEnd && r.salesEnd === toLocalInput(r.saved.salesEnd) ? r.saved.salesEnd : new Date(r.salesEnd).toISOString();
      return {
        ...kept,
        id: r.saved?.id || newPackageId(name, taken),
        name,
        price: rowUsd(r, currency),
        ...(note ? { note } : {}),
        ...(capacity ? { capacity } : {}),
        ...(salesEnd ? { salesEnd } : {}),
        ...(groupSize > 1 ? { groupSize } : {}),
      };
    });
}

const iconBtn = "w-9 h-9 flex items-center justify-center hover:bg-[#f2f2f2] cursor-pointer disabled:opacity-25 disabled:cursor-default disabled:hover:bg-transparent";

export function EventPackagesPanel({
  rows,
  currency,
  capacity,
  soldByPackage,
  onRows,
  onCurrency,
  onCapacity,
}: {
  rows: PackageRow[];
  currency: string;
  /** The event's total capacity (0 = no limit). */
  capacity: number;
  /** Tickets sold so far, by package id. */
  soldByPackage: Record<string, number>;
  onRows: (rows: PackageRow[]) => void;
  onCurrency: (currency: string) => void;
  onCapacity: (capacity: number) => void;
}) {
  // The package open in the side panel; index = rows.length for a new one.
  const [editing, setEditing] = useState<{ index: number; row: PackageRow } | null>(null);
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const isNew = !!editing && editing.index === rows.length;
  const close = useCallback(() => setEditing(null), []);

  const open = (index: number) => {
    const row = rows[index] || blankPackage();
    setError("");
    setMore(!!(row.salesEnd || row.groupSize || row.note));
    setEditing({ index, row });
  };
  const edit = (patch: Partial<PackageRow>) => setEditing((e) => e && { ...e, row: { ...e.row, ...patch } });
  const finish = () => {
    if (!editing) return;
    const problem = isBlank(editing.row) ? "Give the package a name and a price." : packagesError([editing.row], currency);
    if (problem) return setError(problem);
    onRows(isNew ? [...rows, editing.row] : rows.map((r, j) => (j === editing.index ? editing.row : r)));
    close();
  };
  const move = (i: number, dir: -1 | 1) => {
    const next = [...rows];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    onRows(next);
  };
  const remove = (i: number) => {
    const sold = soldByPackage[rows[i].saved?.id || ""] || 0;
    const question = sold
      ? `${sold} ${rows[i].name} ticket${sold === 1 ? " has" : "s have"} been sold. Take this package off sale anyway? Those tickets stay valid.`
      : `Remove ${rows[i].name || "this package"}?`;
    if (!window.confirm(question)) return;
    onRows(rows.filter((_, j) => j !== i));
    close();
  };
  const quantities = rows.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2.5 text-[13px] font-bold">
          Prices in
          <select value={currency} onChange={(e) => onCurrency(e.target.value)} className="bg-white border border-[#cfcfcf] h-11 px-3 text-sm font-bold cursor-pointer outline-none focus:border-black">
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => open(rows.length)} className="inline-flex items-center gap-2 h-11 px-5 bg-black text-white text-sm font-bold cursor-pointer hover:bg-neutral-800">
          <Plus className="w-4 h-4" /> Add package
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="bg-white border border-dashed border-[#b5b5b5] py-12 px-6 text-center">
          <p className="font-bold text-lg">No tickets yet</p>
          <p className="text-[15px] text-[#666] mt-1">Add your first package, for example Silver or VIP. Until then the page says “On sale soon”.</p>
        </div>
      ) : (
        <ul className="bg-white border border-[#e4e4e4] divide-y divide-[#e4e4e4]">
          {rows.map((row, i) => {
            const sold = soldByPackage[row.saved?.id || ""] || 0;
            const details = [
              Number(row.groupSize) > 1 ? `${row.groupSize} people per ticket` : "",
              row.salesEnd ? `Sales end ${fmtDateTime(new Date(row.salesEnd).toISOString())}` : "",
              row.note.trim(),
            ].filter(Boolean);
            return (
              <li key={row.saved?.id || `new-${i}`} className="flex items-center gap-1 sm:gap-2 pr-2 sm:pr-4">
                <button type="button" onClick={() => open(i)} className="min-w-0 flex-1 flex flex-wrap items-center gap-x-6 gap-y-1 pl-5 sm:pl-6 pr-2 py-5 text-left cursor-pointer group">
                  <span className="min-w-0 flex-1 basis-40">
                    <span className="block text-[17px] font-bold group-hover:underline underline-offset-4 break-words">{row.name || "Unnamed package"}</span>
                    {details.length > 0 && <span className="block text-[13px] text-[#666] mt-1">{details.join(" · ")}</span>}
                  </span>
                  <span className="text-[13px] text-[#666] whitespace-nowrap">Sold <b className="text-black">{sold.toLocaleString()}</b>{Number(row.quantity) > 0 ? ` of ${Number(row.quantity).toLocaleString()}` : ""}</span>
                  <span className="text-[17px] font-bold whitespace-nowrap sm:w-32 sm:text-right">{money(Number(row.price) || 0, currency)}</span>
                </button>
                {rows.length > 1 && (
                  <span className="hidden sm:flex flex-col">
                    <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className={`${iconBtn} !h-7`} title="Move up" aria-label={`Move ${row.name} up`}><ChevronUp className="w-4 h-4" /></button>
                    <button type="button" onClick={() => move(i, 1)} disabled={i === rows.length - 1} className={`${iconBtn} !h-7`} title="Move down" aria-label={`Move ${row.name} down`}><ChevronDown className="w-4 h-4" /></button>
                  </span>
                )}
                <button type="button" onClick={() => open(i)} className={iconBtn} title="Edit" aria-label={`Edit ${row.name}`}><Pencil className="w-4 h-4" /></button>
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > 1 && <p className="text-[13px] text-[#666]">Buyers see the packages in this order.</p>}

      <div className="bg-white border border-[#e4e4e4] p-6">
        <F label="Most tickets you’ll sell for the whole event" hint="Sales stop at this number, whichever packages are sold. Leave it empty for no limit." className="max-w-md">
          <input type="number" min={0} className={editInput} value={capacity || ""} placeholder="No limit" onChange={(e) => onCapacity(Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
        </F>
        {capacity > 0 && quantities > capacity && (
          <p className="text-[13px] font-bold text-[#7a4f0e] mt-3">
            Your packages add up to {quantities.toLocaleString()} tickets, but sales will stop at {capacity.toLocaleString()}.
          </p>
        )}
      </div>

      {/* Outside the page's event form, so Enter in here never saves the event. */}
      {createPortal(
        <Drawer
          open={!!editing}
          onClose={close}
          title={isNew ? "Add a package" : "Edit package"}
          footer={
            <>
              <button type="button" className={`${btnPrimary} h-11 px-6 !text-sm`} onClick={finish}>{isNew ? "Add package" : "Done"}</button>
              <button type="button" className={`${btnOutline} h-11 px-5 !text-sm`} onClick={close}>Cancel</button>
              {editing && !isNew && (
                <button type="button" onClick={() => remove(editing.index)} className="ml-auto inline-flex items-center gap-2 h-11 px-3 text-sm font-bold text-[#7a2f2f] hover:bg-[#f7ecec] cursor-pointer"><Trash2 className="w-4 h-4" /> Remove</button>
              )}
            </>
          }
        >
          {editing && (
            <div className="space-y-6" onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") finish(); }}>
              {error && <p role="alert" className="text-sm font-bold text-[#7a2f2f] bg-[#f7ecec] px-4 py-3">{error}</p>}
              <F label="Package name"><input autoFocus={isNew} className={editInput} value={editing.row.name} maxLength={80} onChange={(e) => edit({ name: e.target.value })} placeholder="e.g. Silver" /></F>
              <div className="grid grid-cols-2 gap-4">
                <F label={`Price (${currency})`}><input type="number" min={0} step="any" className={editInput} value={editing.row.price} onChange={(e) => edit({ price: e.target.value })} placeholder="0" /></F>
                <F label="How many to sell"><input type="number" min={0} className={editInput} value={editing.row.quantity} onChange={(e) => edit({ quantity: e.target.value })} placeholder="No limit" /></F>
              </div>
              <p className="text-[13px] text-[#666]">Buyers see prices in their own currency.</p>
              <div className="border-t border-[#e4e4e4] pt-5">
                <button type="button" aria-expanded={more} onClick={() => setMore((v) => !v)} className="flex items-center gap-2 text-[15px] font-bold cursor-pointer">
                  More settings <ChevronDown className={`w-4 h-4 transition-transform ${more ? "rotate-180" : ""}`} />
                </button>
                {more ? (
                  <div className="space-y-6 mt-5">
                    <F label="Short description" hint="Shown under the package name."><input className={editInput} value={editing.row.note} maxLength={200} onChange={(e) => edit({ note: e.target.value })} placeholder="e.g. Front rows, includes a drink" /></F>
                    <F label="People per ticket" hint="For group tickets: 4 means one ticket lets four people in."><input type="number" min={1} max={20} className={editInput} value={editing.row.groupSize} onChange={(e) => edit({ groupSize: e.target.value })} placeholder="1" /></F>
                    <F label="Stop selling on" hint="Leave it empty to sell until the event."><input type="datetime-local" className={editInput} value={editing.row.salesEnd} onChange={(e) => edit({ salesEnd: e.target.value })} /></F>
                  </div>
                ) : <p className="text-[13px] text-[#666] mt-1">Description, group tickets, when sales stop</p>}
              </div>
            </div>
          )}
        </Drawer>,
        document.body,
      )}
    </>
  );
}
