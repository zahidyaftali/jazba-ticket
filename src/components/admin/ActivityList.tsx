import React, { useMemo, useState } from "react";
import { Download } from "lucide-react";
import type { ActivityEntry } from "../../services/organizerToolsService";
import { Badge, DataTable, EmptyRow, SearchInput, TableFooter, Toolbar, btnOutline, downloadCsv, fmtDateTime, selectCls, tdCls, thCls, timeAgo, type Tone } from "./ui";

/** Which area an activity belongs to, from its action name. */
export function activityArea(action: string): string {
  if (action.startsWith("order.") || /^tools\.(issue|resend|cancel)-ticket$/.test(action)) return "Orders & tickets";
  if (action.startsWith("checkin.")) return "Check-in";
  if (action.startsWith("event.")) return "Events";
  if (action.startsWith("payout.")) return "Payouts";
  if (action.startsWith("organizer.") || action.startsWith("account.")) return "Account";
  if (action.startsWith("tools.staff-")) return "Door staff";
  if (action.startsWith("tools.waitlist-")) return "Waitlist";
  if (action.startsWith("promo.")) return "Discount codes";
  if (action.startsWith("access.")) return "Permissions";
  if (action.startsWith("request.")) return "Requests";
  return "Other";
}

const ACTOR: Record<string, { label: string; tone: Tone }> = {
  admin: { label: "Jazba", tone: "dark" },
  manager: { label: "Jazba", tone: "dark" },
  organizer: { label: "Organiser", tone: "info" },
  door: { label: "Door staff", tone: "neutral" },
  buyer: { label: "Buyer", tone: "neutral" },
  stripe: { label: "Stripe", tone: "warning" },
  system: { label: "Automatic", tone: "neutral" },
};

/** The extra facts worth showing under a line (a reason or a note). */
function extraLine(e: ActivityEntry): string {
  const d = e.details || {};
  return [d.reason, d.note].filter((v) => typeof v === "string" && v).join(" · ");
}

/**
 * A searchable list of activity entries with a CSV export. Used in the
 * organiser portal (their own entries) and the admin portal (everyone's).
 */
export function ActivityTable({
  entries,
  organizerName,
  eventTitle,
  onOpenOrder,
  filename = "activity.csv",
}: {
  entries: ActivityEntry[];
  /** Admin view: show an Organiser column using this lookup. */
  organizerName?: (organizerId: string) => string;
  eventTitle?: (eventId: string) => string;
  onOpenOrder?: (orderId: string) => void;
  filename?: string;
}) {
  const [q, setQ] = useState("");
  const [area, setArea] = useState("");

  const areas = useMemo(() => [...new Set(entries.map((e) => activityArea(e.action)))].sort(), [entries]);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return entries.filter((e) => {
      if (area && activityArea(e.action) !== area) return false;
      if (!term) return true;
      const hay = [
        e.summary,
        e.by,
        e.orderId,
        e.eventId && eventTitle ? eventTitle(e.eventId) : "",
        e.organizerId && organizerName ? organizerName(e.organizerId) : "",
        extraLine(e),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(term);
    });
  }, [entries, q, area, eventTitle, organizerName]);

  const exportCsv = () =>
    downloadCsv(filename, [
      ["Time", "Area", "Who", "Role", "What", "Order", "Event", ...(organizerName ? ["Organiser"] : []), "Reason / note"],
      ...shown.map((e) => [
        e.at,
        activityArea(e.action),
        e.by,
        ACTOR[e.actor]?.label || e.actor,
        e.summary,
        e.orderId || "",
        e.eventId ? (eventTitle?.(e.eventId) || e.eventId) : "",
        ...(organizerName ? [e.organizerId ? organizerName(e.organizerId) : ""] : []),
        extraLine(e),
      ]),
    ]);

  const cols = organizerName ? 5 : 4;

  return (
    <div className="bg-white border border-[#e4e4e4]">
      <Toolbar>
        <SearchInput value={q} onChange={setQ} placeholder="Search by order, email or what happened…" />
        <select value={area} onChange={(e) => setArea(e.target.value)} className={selectCls} aria-label="Filter by area">
          <option value="">All areas</option>
          {areas.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <button type="button" className={btnOutline} onClick={exportCsv} disabled={!shown.length}>
          <Download className="w-3.5 h-3.5" /> CSV
        </button>
      </Toolbar>
      <DataTable
        head={
          <>
            <th className={thCls}>When</th>
            <th className={thCls}>Who</th>
            <th className={thCls}>What happened</th>
            {organizerName && <th className={thCls}>Organiser</th>}
            <th className={thCls}>Area</th>
          </>
        }
      >
        {shown.length === 0 ? (
          <EmptyRow
            colSpan={cols}
            title={entries.length ? "Nothing matches" : "No activity yet"}
            sub={entries.length ? "Try another search or area." : "Refunds, cancellations, issued tickets, payout changes and event reviews will show here."}
          />
        ) : (
          shown.map((e) => {
            const actor = ACTOR[e.actor] || { label: e.actor, tone: "neutral" as Tone };
            const extra = extraLine(e);
            const title = e.eventId && eventTitle ? eventTitle(e.eventId) : "";
            return (
              <tr key={e.id} className="align-top">
                <td className={`${tdCls} whitespace-nowrap`}>
                  <span className="block font-bold text-black">{timeAgo(e.at)}</span>
                  <span className="block text-[11px] text-[#8a8a8a]">{fmtDateTime(e.at)}</span>
                </td>
                <td className={tdCls}>
                  <span className="block font-medium text-black break-all">{e.by}</span>
                  <span className="mt-1 inline-block">
                    <Badge tone={actor.tone}>{actor.label}</Badge>
                  </span>
                </td>
                <td className={`${tdCls} min-w-[260px]`}>
                  <span className="block text-black">{e.summary}</span>
                  {(title || e.orderId) && (
                    <span className="block text-[11px] text-[#8a8a8a] mt-0.5">
                      {title}
                      {title && e.orderId ? " · " : ""}
                      {e.orderId &&
                        (onOpenOrder ? (
                          <button type="button" onClick={() => onOpenOrder(e.orderId!)} className="font-mono underline hover:text-black cursor-pointer">
                            {e.orderId}
                          </button>
                        ) : (
                          <span className="font-mono">{e.orderId}</span>
                        ))}
                    </span>
                  )}
                  {extra && <span className="block text-[11px] text-[#666] mt-0.5 italic">“{extra}”</span>}
                </td>
                {organizerName && <td className={tdCls}>{e.organizerId ? organizerName(e.organizerId) : "—"}</td>}
                <td className={`${tdCls} whitespace-nowrap text-[#666]`}>{activityArea(e.action)}</td>
              </tr>
            );
          })
        )}
      </DataTable>
      <TableFooter shown={shown.length} total={entries.length} noun="entries" />
    </div>
  );
}
