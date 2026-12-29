import React, { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { listActivity, type ActivityEntry } from "../../../services/organizerToolsService";
import { ActivityTable } from "../../admin/ActivityList";
import { PageHeader, btnOutline } from "../../admin/ui";
import { useOrg } from "../OrganizerContext";

/** Everything done on this organiser's events and account: refunds,
 *  cancellations, issued tickets, door staff and payout changes, reviews. */
export default function OrgActivityPage() {
  const { events, toolOrgId } = useOrg();
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setEntries(await listActivity(toolOrgId));
    } catch (err: any) {
      setError(err?.message || "Couldn’t load the activity log.");
    } finally {
      setLoading(false);
    }
  }, [toolOrgId]);

  useEffect(() => {
    load();
  }, [load]);

  const eventTitle = useCallback((id: string) => events.find((e) => e.id === id)?.title || "", [events]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Activity log"
        sub="A record of changes to your orders, tickets, door staff, payout details and events — who made each one and when. Entries are written by our server and can’t be edited."
        actions={
          <button type="button" className={btnOutline} onClick={load} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        }
      />
      {error && <p className="bg-[#f7ecec] text-[#7a2f2f] text-sm font-medium px-4 py-3">{error}</p>}
      {entries === null ? (
        !error && (
          <div className="py-16 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-[#8a8a8a]" />
          </div>
        )
      ) : (
        <ActivityTable entries={entries} eventTitle={eventTitle} filename="activity.csv" />
      )}
    </div>
  );
}
