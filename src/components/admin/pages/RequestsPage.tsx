import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Inbox, Loader2, RefreshCw, X } from "lucide-react";
import { fetchRequests } from "../../../services/adminOrdersService";
import { REQUEST_TYPE_LABELS, decideOrgRequest, type OrgRequest, type RequestStatus } from "../../../services/organizerToolsService";
import { useAdmin } from "../AdminContext";
import { Badge, EmptyState, FilterTabs, PageHeader, btnDark, btnOutline, fmtDateTime, inputCls, type Tone } from "../ui";

const STATUS: Record<RequestStatus, { label: string; tone: Tone }> = {
  open: { label: "Waiting", tone: "warning" },
  processing: { label: "Being done", tone: "info" },
  approved: { label: "Approved", tone: "positive" },
  declined: { label: "Declined", tone: "negative" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
};

const APPROVE_WARNING: Record<string, string> = {
  tickets: "The new ticket types, prices and quantities go live on the event page at once.",
  comps: "The tickets are issued at once (and emailed to the guest if they asked).",
  refund: "The buyer’s card is refunded at once through Stripe. This can’t be undone.",
};

/** Organisers' requests (ticket changes on live events, guest tickets,
 *  refunds): approving one carries it out on the server. */
export default function RequestsPage() {
  const { notify, fail, navigate, openBooking, bookingById } = useAdmin();
  const [list, setList] = useState<OrgRequest[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<"open" | "all">("open");
  const [declining, setDeclining] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setList(await fetchRequests(300));
    } catch (err: any) {
      setError(
        err?.code === "permission-denied"
          ? "Requests need the latest security rules. Publish the database security rules from the Dashboard, then refresh."
          : err?.message || "Couldn’t load the requests.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const waiting = useMemo(() => (list || []).filter((r) => r.status === "open" || r.status === "processing"), [list]);
  const shown = tab === "open" ? waiting : list || [];

  const decide = async (r: OrgRequest, approve: boolean) => {
    if (approve && !window.confirm(`Approve: ${r.summary}\n\n${APPROVE_WARNING[r.type] || ""}`)) return;
    if (!approve && !note.trim()) return fail("Say why it’s declined — the organiser sees this.");
    setBusy(r.id);
    try {
      const res = await decideOrgRequest(r.id, approve, approve ? "" : note.trim());
      notify(approve ? `Approved${res.result ? ` — ${res.result}` : ""}. The organiser has been emailed.` : "Declined. The organiser has been emailed.");
      setDeclining("");
      setNote("");
      await load();
    } catch (err: any) {
      fail(err?.message || "That didn’t work.");
      await load();
    } finally {
      setBusy("");
      // The sidebar's count of waiting requests.
      window.dispatchEvent(new Event("jz-requests-changed"));
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Requests"
        sub="What organisers have asked for: ticket changes on live events, guest tickets and refunds. Approving one does it straight away; the organiser is emailed either way. Change what an organiser can do without asking on their page under Organisers."
        actions={
          <button type="button" className={btnOutline} onClick={load} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        }
      />
      <FilterTabs
        value={tab}
        onChange={(v) => setTab(v as "open" | "all")}
        tabs={[
          { id: "open", label: "Waiting", count: waiting.length },
          { id: "all", label: "All", count: list?.length || 0 },
        ]}
      />
      {error && <p className="bg-[#f7ecec] text-[#7a2f2f] text-sm font-medium px-4 py-3">{error}</p>}
      {list === null ? (
        !error && (
          <div className="py-16 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-[#8a8a8a]" />
          </div>
        )
      ) : shown.length === 0 ? (
        <div className="bg-white border border-[#e4e4e4] py-14 px-4">
          <EmptyState icon={Inbox} title={tab === "open" ? "Nothing waiting" : "No requests yet"} sub="Organisers’ requests appear here, and you get an email for each one." />
        </div>
      ) : (
        <ul className="space-y-3">
          {shown.map((r) => {
            const s = STATUS[r.status] || STATUS.open;
            const open = r.status === "open" || r.status === "processing";
            return (
              <li key={r.id} className="bg-white border border-[#e4e4e4] p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="dark" dot={false}>
                    {REQUEST_TYPE_LABELS[r.type] || r.type}
                  </Badge>
                  <Badge tone={s.tone}>{s.label}</Badge>
                  <span className="text-[11px] text-[#8a8a8a]">
                    {r.organizerName || "Organiser"} · {r.by} · {fmtDateTime(r.createdAt)} · {r.id}
                  </span>
                </div>
                <p className="font-bold mt-2">{r.summary}</p>
                {!!r.lines?.length && (
                  <ul className="list-disc pl-5 mt-1 text-sm text-[#444] space-y-0.5">
                    {r.lines.map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                )}
                <p className="text-[11px] text-[#8a8a8a] mt-2">
                  {r.eventTitle}
                  {r.orderId && (
                    <>
                      {" · "}
                      {bookingById(r.orderId) ? (
                        <button type="button" className="underline font-mono cursor-pointer hover:text-black" onClick={() => openBooking(r.orderId!)}>
                          {r.orderId}
                        </button>
                      ) : (
                        <span className="font-mono">{r.orderId}</span>
                      )}
                    </>
                  )}
                </p>
                {r.result && <p className="text-xs text-[#2f5d1f] mt-2">Done: {r.result}</p>}
                {r.decisionNote && <p className="text-xs text-[#555] mt-1 italic">Note: “{r.decisionNote}”</p>}
                {r.decidedAt && (
                  <p className="text-[11px] text-[#8a8a8a] mt-1">
                    {s.label} {fmtDateTime(r.decidedAt)}
                    {r.decidedBy ? ` by ${r.decidedBy}` : ""}
                  </p>
                )}
                {open && (
                  <div className="mt-4 space-y-2">
                    {r.status === "processing" && (
                      <p className="text-xs text-[#7a4f0e]">Someone started approving this {fmtDateTime(r.processingAt)}. If it’s stuck for over 10 minutes you can decide it again.</p>
                    )}
                    {declining === r.id ? (
                      <div className="space-y-2">
                        <textarea
                          rows={2}
                          className={inputCls}
                          value={note}
                          maxLength={500}
                          onChange={(e) => setNote(e.target.value)}
                          placeholder="Why it’s declined (the organiser sees this)"
                          aria-label="Reason for declining"
                        />
                        <div className="flex gap-2">
                          <button type="button" className={btnDark} disabled={busy === r.id} onClick={() => decide(r, false)}>
                            {busy === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />} Decline
                          </button>
                          <button type="button" className={btnOutline} onClick={() => setDeclining("")}>
                            Back
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className={btnDark} disabled={!!busy} onClick={() => decide(r, true)}>
                          {busy === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Approve
                        </button>
                        <button
                          type="button"
                          className={btnOutline}
                          disabled={!!busy}
                          onClick={() => {
                            setDeclining(r.id);
                            setNote("");
                          }}
                        >
                          <X className="w-3.5 h-3.5" /> Decline…
                        </button>
                        {r.type === "tickets" && r.eventId && (
                          <button type="button" className={btnOutline} onClick={() => navigate(`/admin/events/edit/${encodeURIComponent(r.eventId)}`)}>
                            Open the event
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
