import React from "react";
import { getEventTimestamp, isPastEvent, type EventItem } from "../../types";
import type { OrganizerOrder } from "../../services/organizerService";
import { Badge, fromUsd, money, type Tone } from "../admin/ui";
import { useOrg } from "./OrganizerContext";

/** A USD amount shown in the organiser's chosen currency. */
export function useMoney() {
  const { currency } = useOrg();
  return (usd: number) => money(fromUsd(usd, currency), currency);
}

export function eventDateText(e: any): string {
  if (e?.fullDate && e.fullDate !== e.date) return e.fullDate;
  return [e?.date, e?.year].filter(Boolean).join(" ") || "Date to be set";
}

export interface OrgEventInfo {
  date: string;
  time: string;
  venue: string;
  image: string;
  timestamp: number | null;
}

/** An event's date, place and picture, ready to show. */
export function eventInfoOf(e: any): OrgEventInfo {
  return {
    date: eventDateText(e),
    time: e?.startTime || e?.time || "",
    venue: e?.venue ? [e.venue, e.city].filter(Boolean).join(", ") : e?.location || "",
    image: e?.image || e?.bannerImage || "",
    timestamp: getEventTimestamp(e as EventItem),
  };
}

export type OrgPhase = "live" | "review" | "draft" | "past" | "cancelled";

/** Where one of the organiser's events stands. */
export function phaseOf(e: any): { id: OrgPhase; label: string; tone: Tone } {
  if (e.status === "pending") return { id: "review", label: "In review", tone: "warning" };
  if (e.status === "cancelled") return { id: "cancelled", label: "Cancelled", tone: "negative" };
  if (e.status === "completed" || (e.status === "published" && isPastEvent(e as EventItem))) return { id: "past", label: "Ended", tone: "info" };
  if (e.status === "published") return { id: "live", label: "On sale", tone: "positive" };
  return e.reviewNote ? { id: "draft", label: "Changes requested", tone: "negative" } : { id: "draft", label: "Draft", tone: "neutral" };
}

/** Organisers may delete an event only while it has never been on sale (firestore.rules). */
export const canDelete = (e: any) => (e.status === "draft" || e.status === "pending") && !e.everPublished;
/** Cancelled and completed events can't be edited by their organiser. */
export const canEdit = (e: any) => !["cancelled", "completed"].includes(e.status);

/** An order's one status: cancelled and refunded matter more than "paid". */
export function OrgOrderStatus({ o }: { o: OrganizerOrder }) {
  if (o.status === "cancelled") return <Badge tone="negative">Cancelled</Badge>;
  if (o.refundStatus === "refunded" || o.refundStatus === "partially-refunded") return <Badge tone="neutral">{o.refundStatus === "refunded" ? "Refunded" : "Part refunded"}</Badge>;
  if (o.status === "paid") return <Badge tone="positive">{o.complimentary ? "Free" : o.source === "door" ? `Door, ${o.doorPayment === "card" ? "card" : "cash"}` : "Paid"}</Badge>;
  return <Badge tone={o.status === "failed" ? "negative" : "warning"}>{o.status === "failed" ? "Payment failed" : "Awaiting payment"}</Badge>;
}

export function Hint({ children }: { children: React.ReactNode }) {
  return <p className="text-[13px] text-[#666]">{children}</p>;
}
