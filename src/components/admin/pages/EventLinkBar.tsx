import React, { useState } from "react";
import { Check, Copy, Mail, Share2, Smartphone } from "lucide-react";
import { eventPath, type EventItem } from "../../../types";
import { useNotify } from "../notify";
import { ActionMenu, btnOutline } from "../ui";

/** The event page's full address. */
export const eventUrl = (e: EventItem) => `${window.location.origin}${eventPath(e)}`;

/** Copy an event's link, or share it. */
export function ShareButtons({ event }: { event: EventItem }) {
  const { fail } = useNotify();
  const [copied, setCopied] = useState(false);
  const url = eventUrl(event);
  const text = encodeURIComponent(`${event.title} ${url}`);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      fail("Couldn’t copy the link.");
    }
  };
  return (
    <div className="flex gap-2">
      <button type="button" onClick={() => void copy()} className={`${btnOutline} !text-sm`}>
        {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />} {copied ? "Copied" : "Copy link"}
      </button>
      <ActionMenu
        label={`Share ${event.title}`}
        className={`${btnOutline} !text-sm`}
        items={[
          { label: "WhatsApp", icon: Share2, href: `https://wa.me/?text=${text}` },
          { label: "Facebook", icon: Share2, href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}` },
          { label: "X", icon: Share2, href: `https://twitter.com/intent/tweet?text=${text}` },
          { label: "Email", icon: Mail, href: `mailto:?subject=${encodeURIComponent(event.title)}&body=${text}` },
          typeof navigator.share === "function" && { label: "Another app", icon: Smartphone, onClick: () => void navigator.share({ title: event.title, url }).catch(() => undefined) },
        ]}
      >
        <Share2 className="w-4 h-4" /> Share
      </ActionMenu>
    </div>
  );
}

/** The event's link with copy and share, across the top of its dashboard. */
export function EventLinkBar({ event, isPublic, privateNote = "Buyers can’t open it until you publish." }: { event: EventItem; isPublic: boolean; privateNote?: string }) {
  const url = eventUrl(event);
  return (
    <div className="bg-white border border-[#e4e4e4] px-5 py-4 flex flex-wrap items-center gap-x-4 gap-y-3">
      <span className="text-sm font-bold shrink-0">Event link</span>
      <a href={url} target="_blank" rel="noopener noreferrer" className="text-sm underline underline-offset-4 break-all min-w-0 flex-1 basis-60">
        {url.replace(/^https?:\/\//, "")}
      </a>
      {isPublic ? <ShareButtons event={event} /> : <span className="text-[13px] text-[#7a4f0e] font-bold">{privateNote}</span>}
    </div>
  );
}
