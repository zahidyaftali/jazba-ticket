import { Armchair, Loader2, Ticket, TriangleAlert } from "lucide-react";
import type { TicketOption } from "../../../types";
import { btnOutline, btnPrimary, fromUsd, money } from "../ui";
import { ChoiceCard, StepTitle } from "../pages/eventEditorUi";
import LayoutEditor from "./LayoutEditor";
import { layoutIssues, type Layout } from "./useLayout";

/** The Seating step of the event editors (the Jazba team's and the
 *  organisers'): seat selection on or off, and the map itself. */
export default function SeatingStep({ layout, packages, currency, packagesTouched, saving, otherEvents, onSave, onSaveFirst, onRelease }: {
  layout: Layout;
  /** The ticket packages as saved: seats are sold with these. */
  packages: TicketOption[];
  currency: string;
  /** Packages were changed but not saved yet. */
  packagesTouched: boolean;
  saving: boolean;
  /** Other events with a layout, to copy from. */
  otherEvents: Array<{ id: string; title: string }>;
  onSave: () => void;
  /** Saves an event that isn't in the database yet, so it can have a layout. */
  onSaveFirst: () => void;
  /** Frees seats kept for an unpaid Easypaisa transfer. Only the Jazba team does. */
  onRelease?: (orderId: string) => Promise<void>;
}) {
  const issues = layoutIssues(layout, packages);
  const soldSeats = layout.orders.filter((o) => o.s === "sold").length;
  const choose = (on: boolean) => {
    if (on === layout.enabled) return;
    if (!on && soldSeats && !window.confirm(`${soldSeats} order${soldSeats === 1 ? " has" : "s have"} seats already. Turn seat selection off? New buyers then get no seat number. The layout is kept.`)) return;
    layout.setEnabled(on);
  };
  return (
    <>
      <StepTitle title="Seating" note="Do people get a numbered seat, or just a ticket?" />
      {layout.state === "failed" ? (
        <div className="bg-white border border-[#e4e4e4] p-6 text-[15px]">
          <p className="font-bold text-[#7a2f2f]">{layout.error}</p>
          <button type="button" className={`${btnOutline} mt-4`} onClick={() => void layout.reload()}>Try again</button>
        </div>
      ) : layout.state !== "ready" ? (
        <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : !layout.eventSaved ? (
        <div className="bg-white border border-[#e4e4e4] p-6 text-[15px]">
          <p>Save this event once, then add its seating.</p>
          <button type="button" disabled={saving} className={`${btnPrimary} mt-4`} onClick={onSaveFirst}>{saving ? "Saving…" : "Save the event"}</button>
        </div>
      ) : (
        <>
          <div role="radiogroup" aria-label="Seating" className="grid sm:grid-cols-2 gap-4">
            <ChoiceCard checked={!layout.enabled} onSelect={() => choose(false)} icon={Ticket} title="No seat selection" note="Buyers say how many tickets they want. Good for standing shows and free seating." />
            <ChoiceCard checked={layout.enabled} onSelect={() => choose(true)} icon={Armchair} title="Buyers choose their seats" note="You draw the hall, and buyers pick seats on the map. Each seat is sold once." />
          </div>
          {layout.enabled && (
            <>
              {packagesTouched && (
                <p className="bg-[#fdf6d8] text-[#5c4a00] px-5 py-4 text-[15px] font-bold flex items-center justify-between gap-4">
                  Save your new ticket packages to use them on the map.
                  <button type="button" disabled={saving} onClick={onSave} className="underline cursor-pointer shrink-0">{saving ? "Saving…" : "Save now"}</button>
                </p>
              )}
              <div className="bg-white border border-[#e4e4e4] p-5 sm:p-6">
                <LayoutEditor
                  map={layout.map}
                  onChange={layout.setMap}
                  orders={layout.orders}
                  tiers={packages.map((p) => ({ id: p.id, name: p.name, price: money(fromUsd(p.price, currency), currency), groupSize: p.groupSize }))}
                  otherEvents={otherEvents}
                  onRelease={onRelease}
                />
              </div>
              {layout.map.items.length > 0 && [...issues.blocking, ...issues.notes].map((t) => (
                <p key={t} className="text-[13px] font-bold text-[#7a4f0e] flex items-start gap-2"><TriangleAlert className="w-4 h-4 shrink-0" /> {t}</p>
              ))}
            </>
          )}
        </>
      )}
    </>
  );
}
