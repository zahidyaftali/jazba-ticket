import React from "react";
import { BarChart3, Mail, Share2, Tag } from "lucide-react";
import { useAdmin } from "../AdminContext";
import { DateBlock, EmptyState, PageHeader, btnOutline, btnPrimary } from "../ui";
import { ShareButtons } from "./EventLinkBar";
import BuyerEmail from "./BuyerEmail";
import SiteTracking from "./SiteTracking";
import { eventPhase } from "./eventStats";

const TABS = [
  { id: "share", label: "Share events", icon: Share2 },
  { id: "email", label: "Email", icon: Mail },
  { id: "tracking", label: "Tracking", icon: BarChart3 },
] as const;

/** Every event on sale, ready to share, with its codes and tracking links;
 *  the email to everyone, and the tracking ids. */
export default function MarketingPage() {
  const { allEvents, eventInfo, navigate, data, canOpen, route } = useAdmin();
  // Email and tracking are for full admins only, like Finance.
  const full = canOpen("payments");
  const tab = (full && TABS.find((t) => t.id === route.query.get("tab"))?.id) || "share";
  const live = allEvents
    .map((e) => ({ e, info: eventInfo(e.id) }))
    .filter(({ e, info }) => eventPhase(e, info).id === "live")
    .sort((a, b) => (a.info.timestamp ?? Infinity) - (b.info.timestamp ?? Infinity));

  return (
    <div>
      <PageHeader title="Marketing" sub="Share your upcoming events, set up promo codes, and see which links bring sales." />
      {full && (
        <nav aria-label="Marketing" className="flex gap-1 border-b border-[#dcdcdc] mb-6 overflow-x-auto">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => navigate(`/admin/marketing${id === "share" ? "" : `?tab=${id}`}`)} className={`relative flex items-center gap-2 px-3.5 py-3 text-sm font-bold whitespace-nowrap cursor-pointer transition-colors ${tab === id ? "text-black" : "text-[#666] hover:text-black"}`}>
              <Icon className="w-4 h-4" /> {label}
              {tab === id && <span className="absolute inset-x-0 bottom-0 h-[3px] bg-black" />}
            </button>
          ))}
        </nav>
      )}
      {tab === "email" && <BuyerEmail />}
      {tab === "tracking" && <SiteTracking />}
      {tab === "share" && (live.length === 0 ? (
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
      ))}
    </div>
  );
}
