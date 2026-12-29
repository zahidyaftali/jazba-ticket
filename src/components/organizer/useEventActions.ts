import { useState } from "react";
import { deleteOrganizerEvent, saveOrganizerEvent, setEventVisibility } from "../../services/organizerService";
import { eventUrl } from "../admin/pages/EventLinkBar";
import { useOrg } from "./OrganizerContext";

/** What an organiser may do to an event besides editing it. Putting an event
 *  on sale isn't here: only the Jazba team does that. */
export function useEventActions() {
  const { notify, fail, reload, navigate } = useOrg();
  /** The event being changed right now. */
  const [working, setWorking] = useState("");

  const run = async (id: string, job: () => Promise<unknown>, done: string, problem: string): Promise<boolean> => {
    setWorking(id);
    try {
      await job();
      notify(done);
      await reload();
      return true;
    } catch {
      fail(problem);
      return false;
    } finally {
      setWorking("");
    }
  };
  const toDraft = (e: any, done: string) => run(e.id, () => saveOrganizerEvent(e.id, { status: "draft" }), done, "Couldn’t update the event. Please try again.");

  return {
    working,
    withdraw: (e: any) => toDraft(e, "Moved back to drafts."),
    takeOffSale: (e: any) => {
      if (!window.confirm("Take this event off sale? It disappears from the site until our team publishes it again.")) return;
      void toDraft(e, "Event taken off sale.");
    },
    makePublic: (e: any) => {
      if (!window.confirm("Make this event public? It appears on Jazba Tickets and your followers get an email about it.")) return;
      void run(e.id, () => setEventVisibility(e.id, "public"), "Your event is public now.", "Couldn’t change who can find the event. Please try again.");
    },
    remove: async (e: any) => {
      if (!window.confirm(`Delete “${e.title}”? This can’t be undone.`)) return;
      if (await run(e.id, () => deleteOrganizerEvent(e.id), "Event deleted.", "Couldn’t delete this event.")) navigate("/organizer/events");
    },
    copyLink: async (e: any) => {
      try {
        await navigator.clipboard.writeText(eventUrl(e));
        notify("Event link copied.");
      } catch {
        fail("Couldn’t copy the link.");
      }
    },
  };
}
