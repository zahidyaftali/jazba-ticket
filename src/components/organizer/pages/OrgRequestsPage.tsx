import React, { useCallback, useEffect, useState } from "react";
import { Inbox, Loader2, RefreshCw, Undo2 } from "lucide-react";
import {
  ACCESS_AREAS, REQUEST_TYPE_LABELS, listOrgRequests, withdrawOrgRequest, type OrgRequest, type RequestStatus,
} from "../../../services/organizerToolsService";
import { Badge, EmptyState, PageHeader, Panel, btnOutline, fmtDateTime, type Tone } from "../../admin/ui";
import { useOrg } from "../OrganizerContext";

const STATUS: Record<RequestStatus, { label: string; tone: Tone }> = {
  open: { label: "Waiting", tone: "warning" },
  processing: { label: "Being done", tone: "info" },
  approved: { label: "Approved", tone: "positive" },
  declined: { label: "Declined", tone: "negative" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
};

/** What the organiser has asked the Jazba team for, and what they may do
 *  themselves without asking. */
export default function OrgRequestsPage() {
  const { toolOrgId, access, actingAsAdmin, notify, fail } = useOrg();
  const [list, setList] = useState<OrgRequest[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setList(await listOrgRequests(toolOrgId));
    } catch (err: any) {
      setError(err?.message || "Couldn’t load your requests.");
    } finally {
      setLoading(false);
    }
  }, [toolOrgId]);

  useEffect(() => {
    load();
  }, [load]);

  const withdraw = async (r: OrgRequest) => {
    if (!window.confirm("Withdraw this request? The Jazba team won’t act on it.")) return;
    setBusy(r.id);
    try {
      await withdrawOrgRequest(r.id, toolOrgId);
      notify("Request withdrawn.");
      await load();
    } catch (err: any) {
      fail(err?.message || "Couldn’t withdraw the request.");
    } finally {
      setBusy("");
    }
  };

  const waiting = (list || []).filter((r) => r.status === "open" || r.status === "processing");
  const done = (list || []).filter((r) => r.status !== "open" && r.status !== "processing");

  const card = (r: OrgRequest) => {
    const s = STATUS[r.status] || STATUS.open;
    return (
      <li key={r.id} className="px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="dark" dot={false}>
            {REQUEST_TYPE_LABELS[r.type] || r.type}
          </Badge>
          <Badge tone={s.tone}>{s.label}</Badge>
          <span className="text-[11px] text-[#8a8a8a]">
            {r.id} · sent {fmtDateTime(r.createdAt)}
            {r.decidedAt ? ` · ${s.label.toLowerCase()} ${fmtDateTime(r.decidedAt)}` : ""}
          </span>
        </div>
        <p className="font-bold text-sm mt-2">{r.summary}</p>
        {!!r.lines?.length && (
          <ul className="list-disc pl-5 mt-1 text-xs text-[#555] space-y-0.5">
            {r.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        )}
        {r.result && <p className="text-xs text-[#2f5d1f] mt-2">Done: {r.result}</p>}
        {r.decisionNote && r.status !== "withdrawn" && <p className="text-xs text-[#555] mt-2 italic">Note from the Jazba team: “{r.decisionNote}”</p>}
        {r.status === "open" && (
          <button type="button" className={`${btnOutline} mt-3`} disabled={busy === r.id} onClick={() => withdraw(r)}>
            {busy === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />} Withdraw
          </button>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Requests"
        sub="Ticket changes on live events, guest tickets and refunds you’ve asked the Jazba team for. We usually answer within a day, and email you either way."
        actions={
          <button type="button" className={btnOutline} onClick={load} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        }
      />

      <Panel title="What you can do yourself" sub={actingAsAdmin ? "You’re a Jazba admin, so everything is done at once here." : "Set by the Jazba team. Ask us if you need more."}>
        <ul className="divide-y divide-[#f2f2f2] text-sm">
          {ACCESS_AREAS.map((a) => (
            <li key={a.key} className="py-2.5 flex items-start justify-between gap-4">
              <span>
                <span className="font-bold block">{a.label}</span>
                <span className="text-xs text-[#8a8a8a]">{a.note}</span>
              </span>
              <Badge tone={access[a.key] === "direct" ? "positive" : "neutral"}>{access[a.key] === "direct" ? "Done at once" : "Ask Jazba first"}</Badge>
            </li>
          ))}
          <li className="py-2.5 flex items-start justify-between gap-4">
            <span>
              <span className="font-bold block">Door sales</span>
              <span className="text-xs text-[#8a8a8a]">Selling tickets at the door in Jazba Scan, by you and your door staff. The money stays with you and is listed apart on your statement.</span>
            </span>
            <Badge tone={access.doorSales ? "positive" : "neutral"}>{access.doorSales ? "On" : "Off"}</Badge>
          </li>
        </ul>
      </Panel>

      {error && <p className="bg-[#f7ecec] text-[#7a2f2f] text-sm font-medium px-4 py-3">{error}</p>}
      {list === null ? (
        !error && (
          <div className="py-16 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-[#8a8a8a]" />
          </div>
        )
      ) : list.length === 0 ? (
        <div className="bg-white border border-[#e4e4e4] py-14 px-4">
          <EmptyState icon={Inbox} title="No requests yet" sub="Requests appear here when you change tickets on a live event, ask for guest tickets or ask for a refund." />
        </div>
      ) : (
        <>
          {waiting.length > 0 && (
            <Panel title={`Waiting (${waiting.length})`} bodyClassName="p-0">
              <ul className="divide-y divide-[#f2f2f2]">{waiting.map(card)}</ul>
            </Panel>
          )}
          {done.length > 0 && (
            <Panel title="Answered" bodyClassName="p-0">
              <ul className="divide-y divide-[#f2f2f2]">{done.map(card)}</ul>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
