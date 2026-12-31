import React from 'react';
import { Minus, Plus } from 'lucide-react';
import { AvailableTier, EventItem, orderDiscount, salePrice } from '../types';
import { MAX_TICKETS, MAX_TYPES, Chosen, chosenCount } from '../orderLines';
import { salesEndLabel, tierState } from '../useAvailability';
import type { EventAvailability } from '../services/organizerToolsService';

/** One more of a type fits: up to 10 an order, what's left of the type, and
 *  what's left of the event across all types. */
export function canAdd(option: AvailableTier, chosen: Chosen, avail: EventAvailability | null): boolean {
  const st = tierState(option, avail);
  const own = chosen[option.tier] || 0;
  const total = chosenCount(chosen);
  return (
    st.open && total < MAX_TICKETS && (st.left === null || own < st.left) && (avail?.left == null || total < avail.left) &&
    (own > 0 || Object.values(chosen).filter((q) => q > 0).length < MAX_TYPES)
  );
}

/** Every ticket type with its own − / + so one order can mix them. */
export default function TicketTypes({
  event, tiers, avail, chosen, onChange, format,
}: {
  event: EventItem;
  tiers: AvailableTier[];
  avail: EventAvailability | null;
  chosen: Chosen;
  onChange: (next: Chosen) => void;
  format: (usd: number) => string;
}) {
  const btn = 'w-9 h-9 bg-[#f2f2f2] flex items-center justify-center cursor-pointer hover:bg-[#e8e8e8] disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-[#f2f2f2] transition-colors shrink-0';
  return (
    <div className="px-4 sm:px-5 pb-2 space-y-3">
      {tiers.map((option) => {
        const { tier, name, note, price } = option;
        const st = tierState(option, avail);
        const n = chosen[tier] || 0;
        const label = st.ended ? 'Sales ended' : st.soldOut ? 'Sold out' : st.left !== null && st.left <= 10 ? `Only ${st.left} left` : '';
        const endsSoon = !st.ended && option.salesEnd ? salesEndLabel(option.salesEnd) : '';
        const onSale = !!orderDiscount('', event.id, option).sale;
        const set = (q: number) => onChange({ ...chosen, [tier]: q });
        return (
          <div key={tier} className={`jz-pack ${n > 0 ? 'jz-pack-on' : ''} flex items-center justify-between gap-3 px-4 py-3 ${st.open ? '' : 'opacity-50'}`} data-tier={tier}>
            <div className="min-w-0">
              <span className="font-bold text-sm block">{name}</span>
              {note && <span className="text-xs text-[#666] block">{note}</span>}
              {!note && !!option.groupSize && option.groupSize > 1 && <span className="text-xs text-[#666] block">Number of people: {option.groupSize}</span>}
              <span className="block mt-0.5 text-sm">
                {onSale && <span className="text-xs text-[#8a8a8a] line-through mr-1.5">{format(price)}</span>}
                <span className="font-display font-bold">{format(salePrice(event.id, option))}</span>
              </span>
              {endsSoon && <span className="text-xs text-[#666] block">{endsSoon}</span>}
              {label && <span className={`text-[10px] font-bold tracking-[0.18em] uppercase block mt-0.5 ${st.open ? 'text-[#b45309]' : 'text-[#666]'}`}>{label}</span>}
            </div>
            {st.open && (
              <div className="flex items-center gap-2 shrink-0" role="group" aria-label={`${name}: number of tickets`}>
                <button type="button" className={btn} disabled={n === 0} onClick={() => set(n - 1)} aria-label={`One ${name} ticket fewer`}><Minus className="w-4 h-4" /></button>
                <span className="font-display font-bold text-lg w-6 text-center tabular-nums" aria-live="polite">{n}</span>
                <button type="button" className={btn} disabled={!canAdd(option, chosen, avail)} onClick={() => set(n + 1)} aria-label={`One ${name} ticket more`}><Plus className="w-4 h-4" /></button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
