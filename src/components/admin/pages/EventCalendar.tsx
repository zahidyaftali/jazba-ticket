import React, { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DateBlock, btnOutline } from "../ui";

const dayOf = (ts: number) => new Date(ts).toDateString();

/** What the calendar needs to know about an event. */
interface CalendarRow<E> {
  e: E;
  info: { timestamp: number | null; venue: string };
  phase: { id: string };
}

/** Events by month: a grid, and a list on phones. Used in both portals. */
export default function EventCalendar<E extends { id: string; title: string }>({ rows, onOpen }: { rows: CalendarRow<E>[]; onOpen: (e: E) => void }) {
  const dated = rows.filter((r) => r.info.timestamp !== null);
  const [offset, setOffset] = useState(0);
  // Opens on this month, or on the month of the first event in the list.
  const now = new Date();
  const thisMonth = dated.some((r) => { const d = new Date(r.info.timestamp!); return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth(); });
  const base = thisMonth || !dated.length ? now : new Date(dated[0].info.timestamp!);
  const first = new Date(base.getFullYear(), base.getMonth() + offset, 1);
  const lead = (first.getDay() + 6) % 7; // weeks start on Monday
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((lead + last) / 7) * 7 }, (_, i) => new Date(first.getFullYear(), first.getMonth(), i - lead + 1));
  const month = dated
    .filter((r) => { const d = new Date(r.info.timestamp!); return d.getFullYear() === first.getFullYear() && d.getMonth() === first.getMonth(); })
    .sort((a, b) => a.info.timestamp! - b.info.timestamp!);
  const undated = rows.length - dated.length;
  const arrow = "w-11 h-11 inline-flex items-center justify-center border border-[#b5b5b5] hover:border-black cursor-pointer";

  return (
    <div className="bg-white border border-[#e4e4e4]">
      <div className="flex items-center gap-3 p-4 border-b border-[#e4e4e4]">
        <h2 className="font-display font-bold text-xl mr-auto" aria-live="polite">{first.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</h2>
        <button type="button" onClick={() => setOffset((now.getFullYear() - base.getFullYear()) * 12 + now.getMonth() - base.getMonth())} className={btnOutline}>Today</button>
        <button type="button" onClick={() => setOffset(offset - 1)} className={arrow} aria-label="Previous month"><ChevronLeft className="w-5 h-5" /></button>
        <button type="button" onClick={() => setOffset(offset + 1)} className={arrow} aria-label="Next month"><ChevronRight className="w-5 h-5" /></button>
      </div>
      <div className="hidden md:grid grid-cols-7">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <div key={d} className="px-3 py-2.5 text-[13px] font-bold text-[#444] bg-[#f7f7f7] border-b border-[#e4e4e4]">{d}</div>
        ))}
        {cells.map((d, i) => {
          const inMonth = d.getMonth() === first.getMonth();
          const today = d.toDateString() === now.toDateString();
          const items = dated.filter((r) => dayOf(r.info.timestamp!) === d.toDateString());
          return (
            <div key={d.toISOString()} className={`min-h-[112px] p-2 border-b border-[#ececec] ${i % 7 ? "border-l" : ""} ${inMonth ? "" : "bg-[#fafafa]"}`}>
              <span className={`inline-flex w-7 h-7 items-center justify-center text-[13px] ${today ? "bg-black text-[#ffed00] font-bold" : inMonth ? "text-black" : "text-[#767676]"}`}>{d.getDate()}</span>
              {items.map((r) => (
                <button key={r.e.id} type="button" onClick={() => onOpen(r.e)} title={r.e.title} className={`block w-full text-left px-2 py-1.5 mt-1 text-xs font-bold leading-snug cursor-pointer hover:underline ${r.phase.id === "live" ? "bg-[#ffed00]" : "bg-[#ececec]"}`}>
                  <span className="line-clamp-2">{r.e.title}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <ul className="md:hidden divide-y divide-[#ececec]">
        {month.map((r) => (
          <li key={r.e.id}>
            <button type="button" onClick={() => onOpen(r.e)} className="w-full flex items-center gap-4 p-4 text-left cursor-pointer">
              <DateBlock timestamp={r.info.timestamp} />
              <span className="min-w-0">
                <span className="block font-bold text-[15px]">{r.e.title}</span>
                <span className="block text-[13px] text-[#555]">{r.info.venue}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!month.length && <p className="p-6 text-center text-sm text-[#555]">No events this month.</p>}
      {undated > 0 && <p className="px-4 py-3 border-t border-[#e4e4e4] text-[13px] text-[#555]">{undated} event{undated === 1 ? " has" : "s have"} no date yet. See {undated === 1 ? "it" : "them"} in the list.</p>}
    </div>
  );
}
