import React, { useState } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import {
  ACCESS_AREAS, accessOf, setOrganizerAccess, type AccessMode, type OrganizerAccess, type OrganizerPrivate,
} from "../../../services/organizerToolsService";
import { Panel, btnPrimary, fmtDateTime } from "../ui";
import { useAdmin } from "../AdminContext";

/** What an organiser may do themselves, and what they must ask the Jazba
 *  team for (api/_lib/organizerAccess.ts). Saved on the server, logged in
 *  the activity log, and emailed to the organiser. */
export function OrganizerPermissionsPanel({
  organizerUid,
  saved,
  onSaved,
}: {
  /** The organiser's login uid. */
  organizerUid: string;
  saved: OrganizerPrivate["access"] | undefined;
  onSaved: (access: OrganizerAccess) => void;
}) {
  const { notify, fail, admin } = useAdmin();
  const current = accessOf(saved);
  const [draft, setDraft] = useState<OrganizerAccess>(current);
  const [busy, setBusy] = useState(false);
  const changed = (Object.keys(current) as (keyof OrganizerAccess)[]).some((k) => current[k] !== draft[k]);

  const save = async () => {
    if (draft.refunds === "direct" && current.refunds !== "direct") {
      if (!window.confirm("Let this organiser refund card orders straight away, without your approval? The money leaves Jazba’s Stripe balance at once.")) return;
    }
    setBusy(true);
    try {
      const r = await setOrganizerAccess(organizerUid, draft);
      onSaved(r.access);
      setDraft(r.access);
      notify(r.changed ? "Permissions saved — the organiser has been emailed." : "Nothing changed.");
    } catch (err: any) {
      fail(err?.message || "Couldn’t save the permissions.");
    } finally {
      setBusy(false);
    }
  };

  const choice = (key: Exclude<keyof OrganizerAccess, "doorSales">, value: AccessMode, label: string) => (
    <button
      type="button"
      aria-pressed={draft[key] === value}
      onClick={() => setDraft((d) => ({ ...d, [key]: value }))}
      className={`px-2.5 py-1.5 text-xs font-bold border cursor-pointer ${draft[key] === value ? "bg-black text-white border-black" : "bg-white text-black border-[#e4e4e4] hover:border-black"}`}
    >
      {label}
    </button>
  );

  return (
    <Panel
      title="What they can do themselves"
      sub="Anything left on “Asks Jazba first” comes to Admin → Requests for you to approve."
      action={<ShieldCheck className="w-4 h-4 text-[#6b6b6b]" />}
    >
      <div className="space-y-4 text-sm">
        {ACCESS_AREAS.map((a) => (
          <div key={a.key}>
            <p className="font-bold">{a.label}</p>
            <p className="text-xs text-[#6b6b6b] mb-1.5">{a.note}</p>
            <div className="flex gap-1.5">
              {choice(a.key, "request", "Asks Jazba first")}
              {choice(a.key, "direct", "Does it directly")}
            </div>
          </div>
        ))}
        <label className="flex items-start gap-2.5 cursor-pointer">
          <input type="checkbox" className="w-4 h-4 mt-0.5 accent-black" checked={draft.doorSales} onChange={(e) => setDraft((d) => ({ ...d, doorSales: e.target.checked }))} />
          <span>
            <span className="font-bold block">Door sales</span>
            <span className="text-xs text-[#6b6b6b]">They and their door staff can sell tickets in Jazba Scan. The money stays with them; statements list it apart.</span>
          </span>
        </label>
        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-xs text-[#6b6b6b]">
            {saved?.updatedAt ? `Last changed ${fmtDateTime(saved.updatedAt)}${saved.updatedBy && saved.updatedBy !== admin.email ? ` by ${saved.updatedBy}` : ""}` : "Not changed yet: tickets are done directly, the rest asks Jazba first."}
          </span>
          <button type="button" className={btnPrimary} onClick={save} disabled={!changed || busy}>
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save
          </button>
        </div>
      </div>
    </Panel>
  );
}
