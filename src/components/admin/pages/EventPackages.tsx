import React from "react";
import { PlusCircle, Trash2 } from "lucide-react";
import { getAvailableTiers, type EventItem, type TicketOption } from "../../../types";
import { MIN_TICKET_USD, SEED_LIVE_EVENTS, fixedPrice } from "../../../seedLiveEvents";
import { EditorPanel, addRowBtnCls, fromUsd, money, selectCls, toUsd } from "../ui";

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

const cellCls = "w-full bg-white px-2.5 py-2 text-sm border border-[#e4e4e4] outline-none focus:border-black";
const cellLabelCls = "text-[10px] font-bold text-[#666] block mb-1";
const moveBtnCls = "p-2 border border-[#e4e4e4] bg-white text-xs font-bold cursor-pointer disabled:opacity-30 disabled:cursor-default";
const hintCls = "text-[11px] text-[#8a8a8a] font-medium";

export function EventPackagesPanel({
  rows,
  currency,
  capacity,
  soldByPackage,
  onRows,
  onCurrency,
}: {
  rows: PackageRow[];
  currency: string;
  /** The event's total capacity (0 = no limit). */
  capacity: number;
  /** Tickets sold so far, by package id. */
  soldByPackage: Record<string, number>;
  onRows: (rows: PackageRow[]) => void;
  onCurrency: (currency: string) => void;
}) {
  const setRow = (i: number, patch: Partial<PackageRow>) => onRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, dir: -1 | 1) => {
    const next = [...rows];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    onRows(next);
  };
  const remove = (i: number) => {
    const sold = soldByPackage[rows[i].saved?.id || ""] || 0;
    if (sold && !window.confirm(`${sold} ${rows[i].name} ticket${sold === 1 ? " has" : "s have"} been sold. Take this package off sale anyway? Those tickets stay valid.`)) return;
    onRows(rows.filter((_, j) => j !== i));
  };
  const quantities = rows.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0);

  return (
    <EditorPanel
      title="Ticket packages"
      sub="Add as many as you like, with any name and price. Buyers see them in this order."
      action={
        <button type="button" onClick={() => onRows([...rows, blankPackage()])} className={addRowBtnCls}>
          <PlusCircle className="w-3.5 h-3.5" /> Add package
        </button>
      }
    >
      <label className="flex items-center gap-2 text-xs font-bold text-[#666]">
        Prices in
        <select value={currency} onChange={(e) => onCurrency(e.target.value)} className={`${selectCls} border border-[#e4e4e4] !pl-2`}>
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>

      {rows.length === 0 && <p className={hintCls}>No packages. The event page shows “On sale soon” until you add one.</p>}

      {rows.map((row, i) => {
        const sold = soldByPackage[row.saved?.id || ""] || 0;
        return (
          <div key={i} className="bg-[#f7f7f7] p-3 border border-[#e4e4e4] space-y-2.5">
            <div className="grid grid-cols-12 gap-2">
              <label className="col-span-12 sm:col-span-6">
                <span className={cellLabelCls}>Package name *</span>
                <input className={cellCls} value={row.name} maxLength={80} onChange={(e) => setRow(i, { name: e.target.value })} placeholder="e.g. Early bird" />
              </label>
              <label className="col-span-6 sm:col-span-3">
                <span className={cellLabelCls}>Price ({currency}) *</span>
                <input type="number" min={0} step="any" className={cellCls} value={row.price} onChange={(e) => setRow(i, { price: e.target.value })} placeholder="0" />
              </label>
              <label className="col-span-6 sm:col-span-3">
                <span className={cellLabelCls}>Quantity</span>
                <input type="number" min={0} className={cellCls} value={row.quantity} onChange={(e) => setRow(i, { quantity: e.target.value })} placeholder="No limit" />
              </label>
              <label className="col-span-12 sm:col-span-5">
                <span className={cellLabelCls}>Sales end</span>
                <input type="datetime-local" className={cellCls} value={row.salesEnd} onChange={(e) => setRow(i, { salesEnd: e.target.value })} />
              </label>
              <label className="col-span-6 sm:col-span-3">
                <span className={cellLabelCls}>People per ticket</span>
                <input type="number" min={1} max={20} className={cellCls} value={row.groupSize} onChange={(e) => setRow(i, { groupSize: e.target.value })} placeholder="1" />
              </label>
              <div className="col-span-6 sm:col-span-4 flex items-end justify-end gap-1">
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className={moveBtnCls} title="Move up" aria-label="Move up">
                  ↑
                </button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === rows.length - 1} className={moveBtnCls} title="Move down" aria-label="Move down">
                  ↓
                </button>
                <button type="button" onClick={() => remove(i)} className="p-2 text-[#7a2f2f] hover:bg-[#f7ecec] cursor-pointer" title="Remove package" aria-label="Remove package">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <input className={cellCls} value={row.note} maxLength={200} onChange={(e) => setRow(i, { note: e.target.value })} placeholder="Short description (optional), e.g. Front rows, includes a drink" aria-label="Package description" />
            {sold > 0 && <p className={hintCls}>{sold} sold so far.</p>}
          </div>
        );
      })}

      {capacity > 0 && quantities > capacity && (
        <p className="text-[11px] font-bold text-[#7a4f0e]">
          These quantities add up to {quantities}, but the event’s capacity is {capacity}: sales stop at {capacity}.
        </p>
      )}
      <p className={hintCls}>
        Buyers see prices in their own currency. A new package with “VIP” in its name gets seat numbers; every other ticket is standing.
      </p>
    </EditorPanel>
  );
}
