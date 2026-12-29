import { useCallback, useEffect, useState } from "react";
import { EMPTY_MAP, mapPlaces, sells, type SeatMap } from "../../../../api/_lib/seatMap";
import { fetchSeating, releaseSeatHold, saveSeating, type AdminSeating, type SeatingOrder } from "../../../services/seatingService";

export interface Layout {
  state: "none" | "loading" | "ready" | "failed";
  error: string;
  /** The event is in the database, so a layout can be saved with it. */
  eventSaved: boolean;
  map: SeatMap;
  enabled: boolean;
  orders: SeatingOrder[];
  dirty: boolean;
  setMap: (map: SeatMap) => void;
  setEnabled: (on: boolean) => void;
  reload: () => Promise<void>;
  /** Saves when something changed. Throws with a message for the team. */
  save: () => Promise<void>;
  release: (orderId: string) => Promise<void>;
}

/** The seating layout of the event being edited. */
export function useLayout(eventId?: string): Layout {
  const [state, setState] = useState<Layout["state"]>(eventId ? "loading" : "none");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<AdminSeating | null>(null);
  const [map, setMap] = useState<SeatMap>(EMPTY_MAP);
  const [enabled, setEnabled] = useState(false);

  const use = useCallback((s: AdminSeating) => {
    setSaved(s);
    setMap(s.map);
    setEnabled(s.enabled);
  }, []);
  const reload = useCallback(async () => {
    if (!eventId) return;
    setState("loading");
    try {
      use(await fetchSeating(eventId));
      setState("ready");
      setError("");
    } catch (err: any) {
      setError(err?.message || "The seating layout couldn’t be loaded.");
      setState("failed");
    }
  }, [eventId, use]);
  useEffect(() => {
    void reload();
  }, [reload]);

  const dirty = state === "ready" && !!saved && (map !== saved.map || enabled !== saved.enabled);
  return {
    state, error, map, enabled, dirty,
    eventSaved: !!saved?.saved,
    orders: saved?.orders || [],
    setMap, setEnabled, reload,
    save: async () => {
      if (!eventId || !saved || !dirty) return;
      use(await saveSeating(eventId, { map, enabled, revision: saved.revision }));
    },
    release: async (orderId) => {
      if (!eventId) return;
      const next = await releaseSeatHold(eventId, orderId);
      // Keep any unsaved drawing; only who has what changed.
      setSaved((s) => (s ? { ...s, orders: next.orders } : next));
    },
  };
}

/** What still needs doing before a seated event is sold. */
export function layoutIssues(layout: Pick<Layout, "enabled" | "map">, tiers: Array<{ id: string; name: string; groupSize?: number }>): { blocking: string[]; notes: string[] } {
  const blocking: string[] = [];
  const notes: string[] = [];
  if (!layout.enabled) return { blocking, notes };
  const places = mapPlaces(layout.map);
  if (!places.length) blocking.push("Seat selection is on, but the layout has no seats yet.");
  if (layout.map.items.some((i) => sells(i) && !i.label.trim())) blocking.push("A part of the layout has no name.");
  const ids = new Set(tiers.map((t) => t.id));
  const unsold = places.filter((p) => !p.tiers.some((t) => ids.has(t))).length;
  if (places.length && unsold === places.length) blocking.push("No seats have a ticket package yet. Choose them under Seating → Set the packages.");
  else if (unsold) notes.push(`${unsold.toLocaleString()} place${unsold === 1 ? " has" : "s have"} no ticket package, so ${unsold === 1 ? "it isn’t" : "they aren’t"} for sale.`);
  if (places.length && unsold !== places.length) {
    for (const t of tiers) if (!places.some((p) => p.tiers.includes(t.id))) notes.push(`${t.name} isn’t on the layout: it’s sold without a seat number.`);
  }
  return { blocking, notes };
}
