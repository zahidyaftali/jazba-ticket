import React, { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { fetchActivity } from "../../../services/adminOrdersService";
import type { ActivityEntry } from "../../../services/organizerToolsService";
import { ActivityTable } from "../ActivityList";
import { useAdmin } from "../AdminContext";
import { PageHeader, btnOutline } from "../ui";

/** Every recorded change across the site: refunds, cancellations, payout
 *  changes, organiser decisions, event reviews and organiser tools. */
export default function ActivityPage() {
  const { data, eventById, openBooking, bookingById } = useAdmin();
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setEntries(await fetchActivity(500));
    } catch (err: any) {
      setError(
        err?.code === "permission-denied"
          ? "The activity log needs the latest security rules. Publish the database security rules from the Dashboard, then refresh."
          : err?.message || "Couldn’t load the activity log.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const organizerName = useCallback(
    (id: string) => data.organizers.find((o) => o.userId === id || o.id === id)?.companyName || id,
    [data.organizers],
  );
  const eventTitle = useCallback((id: string) => eventById(id)?.title || "", [eventById]);
  // Only open orders that still exist (a deleted one has nothing to show).
  const openOrder = useCallback((id: string) => (bookingById(id) ? openBooking(id) : undefined), [bookingById, openBooking]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Activity log"
        sub="Who changed what, and when: refunds, cancellations, issued tickets, payout details, organiser decisions and event reviews. Written by the server; nobody can edit or remove entries from the portal. Showing the newest 500."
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
        <ActivityTable entries={entries} organizerName={organizerName} eventTitle={eventTitle} onOpenOrder={openOrder} filename="jazba-activity.csv" />
      )}
    </div>
  );
}
