// "Promote & track" on an event: visits to the event page, tracking links
// for each place the organiser shares it (Instagram bio, WhatsApp group,
// flyer QR code…) and which of them bring sales. Used in the organiser
// portal and on the admin Event sales page.
//
// Visits come from POST /api/track (api/_lib/insights.ts); orders and sales
// from the orders passed in, each carrying the link it came through (`ref`).
import React, { useCallback, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { Check, Copy, Link2, Loader2, MousePointerClick, Percent, Plus, QrCode, ShoppingBag, Trash2 } from "lucide-react";
import { auth } from "../../firebase";
import { cleanRef } from "../../../api/_lib/refCode";
import { Panel, StatTile, btnDark, btnOutline, inputCls, money, tdCls, thCls } from "../admin/ui";

export interface SourceOrder {
  /** '' when the buyer didn't come through a link. */
  ref: string;
  tickets: number;
  /** What was paid, in `currency`. */
  amount: number;
  currency: string;
}

interface TrackingLink {
  code: string;
  label: string;
  createdAt: string;
}

interface Insights {
  views: number;
  since: string;
  /** dYYYYMMDD → visits, the last 90 days. */
  days: Record<string, number>;
  refs: Record<string, number>;
  links: TrackingLink[];
}

async function track<T>(action: string, body: Record<string, unknown>): Promise<T> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error("Please sign in again.");
  let res: Response;
  try {
    res = await fetch("/api/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, action, idToken }),
    });
  } catch {
    throw new Error("Could not reach the server.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "That didn’t work. Please try again.");
  return data as T;
}

const dayKey = (d: Date) => `d${d.toISOString().slice(0, 10).replace(/-/g, "")}`;

/** A count from a map, own keys only (a link named "constructor" is fine). */
const countOf = (map: Record<string, number>, key: string) => (Object.prototype.hasOwnProperty.call(map, key) ? Number(map[key]) || 0 : 0);

/** Visits over the last `n` days (today included). */
function visitsIn(days: Record<string, number>, n: number): number {
  const from = dayKey(new Date(Date.now() - (n - 1) * 86400000));
  return Object.entries(days).reduce((sum, [k, v]) => (k >= from ? sum + v : sum), 0);
}

const pct = (orders: number, visits: number) => (visits > 0 ? `${((orders / visits) * 100).toFixed(orders / visits < 0.1 ? 1 : 0)}%` : "—");

function amountsText(amounts: Record<string, number>): string {
  const parts = Object.entries(amounts).filter(([, v]) => v > 0);
  return parts.length ? parts.map(([cur, v]) => money(v, cur)).join(" + ") : "—";
}

export function EventInsights({
  eventId,
  eventPath,
  orders,
  canEdit = true,
  notify,
  fail,
}: {
  eventId: string;
  /** The event page's path, e.g. /events/a-night-of-barakah. */
  eventPath: string;
  /** Paid online orders for the event (not guest tickets or door sales). */
  orders: SourceOrder[];
  canEdit?: boolean;
  notify: (msg: string) => void;
  fail: (msg: string) => void;
}) {
  const [data, setData] = useState<Insights | null>(null);
  const [error, setError] = useState("");
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState("");
  const [qr, setQr] = useState<{ code: string; url: string } | null>(null);

  const load = useCallback(() => {
    setError("");
    track<Insights>("insights", { eventId })
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [eventId]);
  useEffect(load, [load]);

  const base = `${window.location.origin}${eventPath}`;
  const linkUrl = (code: string) => `${base}?ref=${encodeURIComponent(code)}`;

  const rows = useMemo(() => {
    if (!data) return [];
    const byRef = new Map<string, { orders: number; tickets: number; amounts: Record<string, number> }>();
    for (const o of orders) {
      const key = cleanRef(o.ref);
      const r = byRef.get(key) || { orders: 0, tickets: 0, amounts: {} };
      r.orders += 1;
      r.tickets += o.tickets;
      r.amounts[o.currency] = (r.amounts[o.currency] || 0) + o.amount;
      byRef.set(key, r);
    }
    const none = { orders: 0, tickets: 0, amounts: {} as Record<string, number> };
    const linked = new Set(data.links.map((l) => l.code));
    const out = data.links.map((l) => ({ code: l.code, label: l.label, link: true, visits: countOf(data.refs, l.code), ...(byRef.get(l.code) || none) }));
    // Sources seen without a link made here: ads' utm_source, old links.
    const others = new Set([...Object.keys(data.refs), ...[...byRef.keys()].filter(Boolean)]);
    for (const code of [...others].sort()) {
      if (linked.has(code)) continue;
      out.push({ code, label: code === "other" ? "Other sources" : code, link: false, visits: countOf(data.refs, code), ...(byRef.get(code) || none) });
    }
    const viaLinks = Object.keys(data.refs).reduce((sum, k) => sum + countOf(data.refs, k), 0);
    out.push({ code: "", label: "Direct / no link", link: false, visits: Math.max(0, data.views - viaLinks), ...(byRef.get("") || none) });
    return out;
  }, [data, orders]);

  const totalOrders = orders.length;

  const saveLinks = async (links: { code: string; label: string }[], message: string) => {
    setSaving(true);
    try {
      const r = await track<{ links: TrackingLink[] }>("links-save", { eventId, links });
      setData((d) => (d ? { ...d, links: r.links } : d));
      notify(message);
      return true;
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const name = label.trim();
    const code = cleanRef(name);
    if (!name || !code) return fail("Give the link a name, e.g. Instagram bio.");
    if (code === "other") return fail("“Other” is kept for unnamed sources. Choose another name.");
    if (data.links.some((l) => l.code === code)) return fail("You already have a link with that name.");
    if (await saveLinks([...data.links, { code, label: name }], "Tracking link added. Copy it and share it.")) setLabel("");
  };

  const remove = async (l: TrackingLink) => {
    if (!data) return;
    if (!window.confirm(`Remove the “${l.label}” link?\n\nThe link keeps working for buyers and its sales still count — it just leaves this list.`)) return;
    await saveLinks(
      data.links.filter((x) => x.code !== l.code),
      "Link removed.",
    );
  };

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(linkUrl(code));
      setCopied(code);
      setTimeout(() => setCopied((c) => (c === code ? "" : c)), 1500);
    } catch {
      fail("Couldn’t copy — select the link and copy it.");
    }
  };

  const showQr = async (code: string) => {
    if (qr?.code === code) return setQr(null);
    try {
      setQr({ code, url: await QRCode.toDataURL(linkUrl(code), { margin: 1, width: 360 }) });
    } catch {
      fail("Couldn’t make the QR code.");
    }
  };

  if (error) {
    return (
      <Panel title="Promote & track">
        <p className="text-sm text-[#7a2f2f] font-bold">{error}</p>
        <button type="button" className={`${btnOutline} mt-3`} onClick={load}>
          Try again
        </button>
      </Panel>
    );
  }
  if (!data) {
    return (
      <Panel title="Promote & track">
        <p className="text-sm text-[#666] flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading visits…
        </p>
      </Panel>
    );
  }

  const week = visitsIn(data.days, 7);
  const sinceText = data.since ? new Date(data.since).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <StatTile label="Page visits" icon={MousePointerClick} value={data.views.toLocaleString()} sub={sinceText ? `Since ${sinceText}` : "Counting from the first visit"} />
        <StatTile label="Visits, last 7 days" icon={MousePointerClick} value={week.toLocaleString()} sub={`${visitsIn(data.days, 30).toLocaleString()} in the last 30 days`} />
        <StatTile label="Online orders" icon={ShoppingBag} value={totalOrders.toLocaleString()} sub="Paid, through the event page" />
        <StatTile label="Conversion" icon={Percent} value={pct(totalOrders, data.views)} sub="Orders for every 100 visits" />
      </div>

      <Panel
        title="Where buyers come from"
        sub="Share a different link in each place you promote the event, then see which ones sell. Ads can use utm_source too."
        bodyClassName=""
      >
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-[#f2f2f2]">
              <tr>
                <th className={thCls}>Source</th>
                <th className={`${thCls} text-right`}>Visits</th>
                <th className={`${thCls} text-right`}>Orders</th>
                <th className={`${thCls} text-right`}>Tickets</th>
                <th className={`${thCls} text-right`}>Sales</th>
                <th className={`${thCls} text-right`}>Conversion</th>
                <th className={thCls}></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f2f2f2]">
              {rows.map((r) => (
                <React.Fragment key={r.code || "direct"}>
                  <tr className="hover:bg-[#fafafa]">
                    <td className={tdCls}>
                      <p className="font-bold">{r.label}</p>
                      {r.link && <p className="text-[11px] text-[#8a8a8a] break-all">{linkUrl(r.code)}</p>}
                      {!r.link && r.code && r.code !== "other" && <p className="text-[11px] text-[#8a8a8a]">ref={r.code}</p>}
                    </td>
                    <td className={`${tdCls} text-right`}>{r.visits.toLocaleString()}</td>
                    <td className={`${tdCls} text-right font-bold`}>{r.orders.toLocaleString()}</td>
                    <td className={`${tdCls} text-right`}>{r.tickets.toLocaleString()}</td>
                    <td className={`${tdCls} text-right whitespace-nowrap`}>{amountsText(r.amounts)}</td>
                    <td className={`${tdCls} text-right`}>{pct(r.orders, r.visits)}</td>
                    <td className={`${tdCls} text-right whitespace-nowrap`}>
                      {r.link && (
                        <span className="inline-flex gap-1">
                          <button type="button" onClick={() => copy(r.code)} className="p-2 border border-[#e4e4e4] hover:border-black cursor-pointer" title="Copy the link" aria-label={`Copy the ${r.label} link`}>
                            {copied === r.code ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                          <button type="button" onClick={() => showQr(r.code)} className="p-2 border border-[#e4e4e4] hover:border-black cursor-pointer" title="QR code for posters and flyers" aria-label={`QR code for the ${r.label} link`}>
                            <QrCode className="w-3.5 h-3.5" />
                          </button>
                          {canEdit && (
                            <button type="button" onClick={() => remove(data.links.find((l) => l.code === r.code)!)} disabled={saving} className="p-2 border border-[#e4e4e4] hover:border-[#be6464] text-[#7a2f2f] cursor-pointer disabled:opacity-40" title="Remove from the list" aria-label={`Remove the ${r.label} link`}>
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                  </tr>
                  {qr?.code === r.code && (
                    <tr>
                      <td colSpan={7} className="px-4 py-4 bg-[#fafafa]">
                        <div className="flex flex-col sm:flex-row items-start gap-4">
                          <img src={qr.url} alt={`QR code for the ${r.label} link`} width={180} height={180} className="border border-[#e4e4e4] bg-white" />
                          <div className="text-sm">
                            <p className="font-bold">QR code for {r.label}</p>
                            <p className="text-[#666] mt-1">Put it on posters and flyers: people who scan it are counted under {r.label}.</p>
                            <a href={qr.url} download={`${r.code}-qr.png`} className={`${btnOutline} mt-3 inline-flex`}>
                              Download PNG
                            </a>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
        {canEdit && (
          <form onSubmit={add} className="flex flex-col sm:flex-row gap-2 px-5 py-4 border-t border-[#f2f2f2]">
            <div className="flex-1 min-w-0">
              <input
                className={inputCls}
                value={label}
                maxLength={60}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="New link, e.g. Instagram bio, WhatsApp group, Flyers"
                aria-label="Name of the new tracking link"
              />
              {cleanRef(label) && <p className="text-[11px] text-[#8a8a8a] mt-1 break-all">{linkUrl(cleanRef(label))}</p>}
            </div>
            <button type="submit" className={`${btnDark} shrink-0 self-start`} disabled={saving || !cleanRef(label)}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Add link
            </button>
          </form>
        )}
        <p className="px-5 pb-4 text-[11px] text-[#8a8a8a] flex items-start gap-1.5">
          <Link2 className="w-3.5 h-3.5 shrink-0 mt-px" />
          A visit counts once per person per day. A buyer counts for the last link they used in the 30 days before buying.
        </p>
      </Panel>
    </div>
  );
}
