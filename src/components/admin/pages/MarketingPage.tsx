import React from "react";
import { Tag } from "lucide-react";
import { useAdmin } from "../AdminContext";
import { DateBlock, EmptyState, PageHeader, btnOutline, btnPrimary } from "../ui";
import { ShareButtons } from "./EventLinkBar";
import BuyerEmail from "./BuyerEmail";
import SiteTracking from "./SiteTracking";
import { eventPhase } from "./eventStats";

/** Every event on sale, ready to share, with its codes and tracking links. */
export default function MarketingPage() {
  const { allEvents, eventInfo, navigate, data, canOpen } = useAdmin();
  const live = allEvents
    .map((e) => ({ e, info: eventInfo(e.id) }))
    .filter(({ e, info }) => eventPhase(e, info).id === "live")
    .sort((a, b) => (a.info.timestamp ?? Infinity) - (b.info.timestamp ?? Infinity));

  return (
    <div>
      <PageHeader title="Marketing" sub="Share your upcoming events, set up promo codes, and see which links bring sales." />
      {live.length === 0 ? (
        <div className="bg-white border border-[#e4e4e4] py-16 px-4">
          <EmptyState title="No events on sale" sub="Publish an event, then share it from here." action={<button type="button" className={btnPrimary} onClick={() => navigate("/admin/events/new")}>Create event</button>} />
        </div>
      ) : (
        <ul className="bg-white border border-[#e4e4e4] divide-y divide-[#ececec]">
          {live.map(({ e, info }) => (
            <li key={e.id} className="p-4 sm:p-5 flex flex-col xl:flex-row xl:items-center gap-4">
              <div className="flex items-center gap-4 min-w-0 flex-1">
                <DateBlock timestamp={info.timestamp} />
                <img src={info.image} alt="" className="hidden sm:block w-16 h-16 object-cover shrink-0 bg-[#f2f2f2]" />
                <div className="min-w-0">
                  <button type="button" onClick={() => navigate(`/admin/events/manage/${encodeURIComponent(e.id)}?tab=marketing`)} className="font-bold text-[15px] text-left hover:underline underline-offset-4 cursor-pointer">{e.title}</button>
                  <span className="block text-[13px] text-[#555]">{info.venue}</span>
                  {e.visibility === "link" && <span className="block text-[13px] text-[#7a4f0e]">Link only: not listed on the site</span>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <ShareButtons event={e} />
                {data.events.some((x) => x.id === e.id) && (
                  <button type="button" onClick={() => navigate(`/admin/events/manage/${encodeURIComponent(e.id)}?tab=marketing`)} className={`${btnOutline} !text-sm`}>
                    <Tag className="w-4 h-4" /> Codes and tracking
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {/* Full admins only, like Finance */}
      {canOpen("payments") && <BuyerEmail />}
      {canOpen("payments") && <SiteTracking />}
    </div>
  );
}
