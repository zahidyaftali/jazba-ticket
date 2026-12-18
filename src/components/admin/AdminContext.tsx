import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { NotifyContext } from "./notify";
import {
  getAllUsers,
  getBookings,
  getEvents,
  getPublishedEvents,
  getUserProfile,
  isUserBootstrappedAdmin,
  getAllArtists,
  getAllOrganizers,
  getAllPayments,
  getTickets,
  UserProfile,
  Booking,
  ArtistProfile,
  OrganizerProfile,
  PaymentDetails,
  TicketPass,
  adminSetUserEmail,
} from "../../services/backendService";
import { getWordPressEvents } from "../../services/wordpressEventsService";
import { migrateOrganizerPrivacy } from "../../services/organizerService";
import { fetchAuthUsers, AuthUserInfo } from "../../services/adminUsersService";
import { fetchCardPayments, CardPayment } from "../../services/adminPaymentsService";
import { EventItem, getEventTimestamp, isPastEvent, passPeople, peoplePerPass, tierDisplayName, ticketSeat, withEventSlugs } from "../../types";
import { SEED_LIVE_EVENTS } from "../../seedLiveEvents";
import { auth, accountEmail } from "../../firebase";
import { printWhenReady, type TicketPrintData } from "../TicketPrintSheet";
import { ADMIN_PERMISSIONS, SECTION_PERMISSION, cleanPermissions, type AdminPermission } from "../../adminAccess";
import { convertMoney, money } from "./ui";

// ── Types ──────────────────────────────────────────────────────────────────

export type AdminEvent = EventItem & { [key: string]: any; source: "site" | "wordpress" };

export interface AdminRoute {
  /** First path segment after /admin, e.g. "tickets" (default "dashboard"). */
  section: string;
  /** Second segment, e.g. "new", "upcoming", "edit". */
  sub: string;
  /** Third segment, e.g. the id after /edit/. */
  id: string;
  query: URLSearchParams;
}

export interface Customer {
  name: string;
  email: string;
  phone: string;
  uid: string;
  registered: boolean;
  photo?: string;
}

/** Everything known about one event, from the event itself or (when the
 *  event was deleted) from the details copied onto the booking. */
export interface EventInfo {
  id: string;
  title: string;
  date: string;
  time: string;
  venue: string;
  image: string;
  category: string;
  /** null when the date is unknown. */
  timestamp: number | null;
  upcoming: boolean;
  event?: AdminEvent;
}

/** A person who holds (or could hold) tickets: a registered member and/or
 *  someone who bought or was issued a ticket as a guest. */
export interface Client {
  key: string;
  name: string;
  email: string;
  phone: string;
  uid: string;
  registered: boolean;
  photo?: string;
  role?: string;
  orders: Booking[];
  tickets: number;
  spentUsd: number;
  lastOrderAt: string;
}

/** Currencies the portal can show amounts in, in the order of the switch. */
export const DISPLAY_CURRENCIES = ["GBP", "USD", "PKR"] as const;
export type DisplayCurrency = (typeof DISPLAY_CURRENCIES)[number];
const CURRENCY_KEY = "jz-admin-currency";

function readDisplayCurrency(): DisplayCurrency {
  try {
    const saved = localStorage.getItem(CURRENCY_KEY);
    if ((DISPLAY_CURRENCIES as readonly string[]).includes(saved || "")) return saved as DisplayCurrency;
  } catch {
    /* storage unavailable — use the default */
  }
  return "GBP";
}

export interface AdminData {
  users: UserProfile[];
  bookings: Booking[];
  events: AdminEvent[];
  wpEvents: AdminEvent[];
  artists: ArtistProfile[];
  organizers: OrganizerProfile[];
  payments: PaymentDetails[];
  tickets: TicketPass[];
}

interface Toast {
  id: number;
  kind: "success" | "error";
  msg: string;
}

/** What the signed-in account may do here: everything (full admin), or
 *  only some areas (a manager — see src/adminAccess.ts). */
export interface AdminAccess {
  full: boolean;
  permissions: AdminPermission[];
}

interface AdminCtx {
  /** Null until the signed-in account's profile has been read. */
  access: AdminAccess | null;
  /** Can this account do <permission>? Full admins can do everything. */
  can: (permission: AdminPermission) => boolean;
  /** Can this account open the portal section <id> (e.g. "events")? */
  canOpen: (section: string) => boolean;
  data: AdminData;
  loading: boolean;
  refreshing: boolean;
  wpLoading: boolean;
  reload: () => Promise<void>;
  /** Card payments read straight from Stripe (the Payments page). */
  cardPayments: CardPayment[];
  cardPaymentsStatus: "loading" | "ready" | "error";
  cardPaymentsError: string;

  route: AdminRoute;
  navigate: (to: string) => void;

  /** Site + WordPress events, with readable slugs. */
  allEvents: AdminEvent[];
  eventById: (id: string) => AdminEvent | undefined;
  eventInfo: (eventId: string, booking?: Booking) => EventInfo;
  userById: (uid: string) => UserProfile | undefined;
  /** A member's email: their profile's, else their sign-in account's, else
   *  the one on their orders. */
  userEmail: (u: UserProfile) => { email: string; source: "profile" | "login" | "orders" | ""; fromOrders: boolean };
  /** Firebase sign-in record for a member (needs FIREBASE_SERVICE_ACCOUNT). */
  authUserFor: (uid: string) => AuthUserInfo | undefined;
  /** How a member signs in: ["Google"], ["Facebook"], ["Email"]… */
  signInMethodsFor: (u: UserProfile) => string[];
  authStatus: "loading" | "ready" | "not-configured" | "error";
  authError: string;
  customerFor: (b: Booking) => Customer;
  bookingById: (id: string) => Booking | undefined;
  passesFor: (bookingId: string) => TicketPass[];
  /** A pass's door check-in in people (a group pass admits several). */
  peopleOnPass: (p: TicketPass) => { total: number; inside: number; left: number };
  tierName: (b: Booking) => string;
  /** What an order paid, in the currency chosen at the top of the portal. */
  amountLabel: (b: Booking) => string;
  /** What an order paid, in the currency it was paid in (for tickets sent to customers). */
  paidLabel: (b: Booking) => string;
  /** What an order paid as a number, in the chosen currency. */
  bookingValue: (b: Booking) => number;

  /** The currency every amount in the portal is shown in. */
  currency: DisplayCurrency;
  setCurrency: (c: DisplayCurrency) => void;
  /** An amount in `from` (default USD) → the chosen currency, as a number. */
  conv: (amount: number, from?: string) => number;
  /** An amount in `from` (default USD) → the chosen currency, formatted. */
  fmt: (amount: number, from?: string) => string;
  clients: Client[];
  /** totalRevenue is USD; revenue is the same total in the chosen currency. */
  analytics: { totalRevenue: number; revenue: number; totalTicketsSold: number; paidOrders: number };

  admin: { uid: string; name: string; email: string; photo: string };
  onLogout: () => void;

  notify: (msg: string) => void;
  fail: (msg: string) => void;
  toasts: Toast[];
  dismissToast: (id: number) => void;

  openBooking: (id: string) => void;
  closeBooking: () => void;
  openBookingId: string | null;

  printTicket: (data: TicketPrintData) => void;
  printData: TicketPrintData | null;
  ticketDataFor: (b: Booking) => TicketPrintData;
}

const Ctx = createContext<AdminCtx | null>(null);

export function useAdmin(): AdminCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAdmin must be used inside <AdminProvider>");
  return ctx;
}

// ── Routing (/admin/<section>/<sub>/<id>) ─────────────────────────────────

function parseRoute(): AdminRoute {
  const parts = window.location.pathname
    .replace(/^\/admin\/?/, "")
    .split("/")
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
  return {
    section: parts[0] || "dashboard",
    sub: parts[1] || "",
    id: parts[2] || "",
    query: new URLSearchParams(window.location.search),
  };
}

// ── Helpers ────────────────────────────────────────────────────────────────

const EMPTY: AdminData = {
  users: [],
  bookings: [],
  events: [],
  wpEvents: [],
  artists: [],
  organizers: [],
  payments: [],
  tickets: [],
};

export function eventDateLabel(e?: EventItem): string {
  if (!e) return "";
  if (e.fullDate && e.fullDate !== e.date) return e.fullDate;
  return [e.date, e.year].filter(Boolean).join(" ") || "Date TBA";
}

export function eventVenueLabel(e?: EventItem & Record<string, any>): string {
  if (!e) return "";
  return e.venue ? [e.venue, e.city].filter(Boolean).join(", ") : e.location || "";
}

/** Stripe saves "Guest" when the buyer gave no name — treat that as blank. */
const realName = (n?: string) => (n && n.trim() && n.trim() !== "Guest" ? n.trim() : "");

// ── Provider ───────────────────────────────────────────────────────────────

export function AdminProvider({ children, onLogout }: { children: React.ReactNode; onLogout: () => void }) {
  const [data, setData] = useState<AdminData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [wpLoading, setWpLoading] = useState(true);
  const [cardPayments, setCardPayments] = useState<CardPayment[]>([]);
  const [cardPaymentsStatus, setCardPaymentsStatus] = useState<AdminCtx["cardPaymentsStatus"]>("loading");
  const [cardPaymentsError, setCardPaymentsError] = useState("");
  const [route, setRoute] = useState<AdminRoute>(parseRoute);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [openBookingId, setOpenBookingId] = useState<string | null>(null);
  const [printData, setPrintData] = useState<TicketPrintData | null>(null);
  const [currency, setCurrencyState] = useState<DisplayCurrency>(readDisplayCurrency);
  const [authUsers, setAuthUsers] = useState<Map<string, AuthUserInfo>>(new Map());
  const [authStatus, setAuthStatus] = useState<AdminCtx["authStatus"]>("loading");
  const [authError, setAuthError] = useState("");
  const authChecked = useRef(false);
  const firstLoad = useRef(true);
  const [access, setAccess] = useState<AdminAccess | null>(null);

  // ---- access: read our own profile first; everything we load depends on it.
  useEffect(() => {
    const me = auth.currentUser;
    (async () => {
      const profile = me ? await getUserProfile(me.uid) : null;
      const full = isUserBootstrappedAdmin(accountEmail(me)) || profile?.role === "admin";
      setAccess({ full, permissions: full ? [...ADMIN_PERMISSIONS] : cleanPermissions(profile?.permissions) });
    })();
  }, []);
  const can = useCallback((p: AdminPermission) => !!access && (access.full || access.permissions.includes(p)), [access]);
  const canOpen = useCallback(
    (section: string) => {
      if (!access) return false;
      const need = SECTION_PERMISSION[section] ?? "full";
      if (need === "any") return true;
      if (need === "full") return access.full;
      return access.full || access.permissions.includes(need);
    },
    [access],
  );
  const toastSeq = useRef(0);

  // ---- toasts
  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const pushToast = useCallback(
    (kind: Toast["kind"], msg: string) => {
      const id = ++toastSeq.current;
      setToasts((t) => [...t.slice(-3), { id, kind, msg }]);
      setTimeout(() => dismissToast(id), kind === "error" ? 9000 : 4000);
    },
    [dismissToast],
  );
  const notify = useCallback((msg: string) => pushToast("success", msg), [pushToast]);
  const fail = useCallback((msg: string) => pushToast("error", msg), [pushToast]);

  // ---- data
  const loadWordPress = useCallback(async () => {
    setWpLoading(true);
    const wp = await getWordPressEvents();
    setData((d) => ({ ...d, wpEvents: wp.map((e) => ({ ...e, source: "wordpress" as const })) }));
    setWpLoading(false);
  }, []);

  const loadCardPayments = useCallback(async () => {
    const result = await fetchCardPayments();
    if (result.status === "ready") {
      setCardPayments(result.payments);
      setCardPaymentsStatus("ready");
      setCardPaymentsError("");
    } else {
      setCardPaymentsStatus("error");
      setCardPaymentsError(result.error);
    }
  }, []);

  const reload = useCallback(async () => {
    if (!access) return;
    if (firstLoad.current) setLoading(true);
    else setRefreshing(true);
    // A limited admin loads only what their areas need: the database
    // refuses the rest anyway (firestore.rules → can()).
    const full = access.full;
    const has = (p: AdminPermission) => full || access.permissions.includes(p);
    const none = async <T,>(): Promise<T[]> => [];
    // Stripe is slower than Firestore — it fills in on its own.
    if (full) loadCardPayments();
    try {
      const [users, bookings, events, artists, organizers, payments, tickets] = await Promise.all([
        full || has("tickets") || has("door-staff") ? getAllUsers() : none<UserProfile>(),
        has("tickets") ? getBookings() : none<Booking>(),
        has("events") ? getEvents() : getPublishedEvents(),
        getAllArtists(),
        has("events") ? getAllOrganizers() : none<OrganizerProfile>(),
        has("tickets") ? getAllPayments() : none<PaymentDetails>(),
        has("tickets") ? getTickets() : none<TicketPass>(),
      ]);
      setData((d) => ({
        ...d,
        users,
        bookings,
        events: events.map((e) => ({ ...(e as any), source: "site" as const })),
        artists,
        organizers,
        payments,
        tickets,
      }));
    } catch (err) {
      console.error(err);
      pushToast("error", "Failed to load dashboard data. Please try again.");
    } finally {
      firstLoad.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, [pushToast, loadCardPayments, access]);

  useEffect(() => {
    reload();
  }, [reload]);
  useEffect(() => {
    loadWordPress();
  }, [loadWordPress]);

  // Once per visit: organisers' fee, review notes and application notes move
  // off their public profiles into the private store (copied first), and old
  // profiles without a status get the 'approved' they always meant. Needed
  // before the newer security rules hide everything but approved profiles.
  const privacyMoved = useRef(false);
  useEffect(() => {
    if (loading || !access?.full || privacyMoved.current || !data.organizers.length) return;
    privacyMoved.current = true;
    migrateOrganizerPrivacy(data.organizers).then(async (moved) => {
      if (!moved) return;
      const organizers = await getAllOrganizers();
      setData((d) => ({ ...d, organizers }));
    });
  }, [loading, data.organizers, access]);

  // ---- sign-in accounts: real emails + sign-in methods from Firebase Auth.
  // Profiles saved without an email (older Google / Facebook sign-ups) are
  // filled in once, here, so every other screen sees the email too.
  useEffect(() => {
    if (loading || !access || authChecked.current) return;
    authChecked.current = true;
    // Sign-in account details come from a full-admin-only server route.
    if (!access.full) {
      setAuthStatus("not-configured");
      return;
    }
    (async () => {
      const result = await fetchAuthUsers();
      if (result.status !== "ready") {
        setAuthStatus(result.status);
        if (result.status === "error") setAuthError(result.error);
        return;
      }
      const map = new Map(result.users.map((u) => [u.uid, u]));
      setAuthUsers(map);
      setAuthStatus("ready");

      const missing = data.users.filter((u) => !u.email && map.get(u.uid)?.email);
      if (!missing.length) return;
      const filled = new Map<string, string>();
      for (const u of missing) {
        const email = map.get(u.uid)!.email;
        try {
          await adminSetUserEmail(u.uid, email);
          filled.set(u.uid, email);
        } catch (err) {
          console.warn("Could not save email for", u.uid, err);
        }
      }
      if (filled.size) {
        setData((d) => ({ ...d, users: d.users.map((u) => (filled.has(u.uid) ? { ...u, email: filled.get(u.uid)! } : u)) }));
        pushToast("success", `Filled in ${filled.size} missing email${filled.size === 1 ? "" : "s"} from Google / Facebook sign-ins.`);
      }
    })();
  }, [loading, data.users, pushToast, access]);

  // ---- routing
  useEffect(() => {
    const onPop = () => setRoute(parseRoute());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // A link like /admin/orders?order=TT-123456 (from the new-order email)
  // opens that order once the data has loaded.
  useEffect(() => {
    if (loading) return;
    const id = new URLSearchParams(window.location.search).get("order");
    if (id) setOpenBookingId(id);
  }, [loading]);

  const navigate = useCallback((to: string) => {
    if (to !== window.location.pathname + window.location.search) {
      window.history.pushState({}, "", to);
    }
    setRoute(parseRoute());
    window.scrollTo({ top: 0 });
  }, []);

  // ---- printing: mount the print sheet, print, unmount
  const printTicket = useCallback((d: TicketPrintData) => {
    setPrintData(d);
    setTimeout(printWhenReady, 50);
  }, []);
  useEffect(() => {
    const done = () => setPrintData(null);
    window.addEventListener("afterprint", done);
    return () => window.removeEventListener("afterprint", done);
  }, []);

  // ---- lookups
  const allEvents = useMemo(() => {
    const firestoreIds = new Set(data.events.map((e) => e.id));
    const seedSiteEvents = SEED_LIVE_EVENTS
      .filter((e) => !firestoreIds.has(e.id))
      .map((e) => ({ ...e, source: "site" as const })) as AdminEvent[];
    return withEventSlugs([...data.wpEvents, ...seedSiteEvents, ...data.events]) as AdminEvent[];
  }, [data.wpEvents, data.events]);
  const eventMap = useMemo(() => new Map(allEvents.map((e) => [e.id, e])), [allEvents]);
  const userMap = useMemo(() => new Map(data.users.map((u) => [u.uid, u])), [data.users]);
  const bookingMap = useMemo(() => new Map(data.bookings.map((b) => [b.id || "", b])), [data.bookings]);
  const passMap = useMemo(() => {
    const m = new Map<string, TicketPass[]>();
    for (const t of data.tickets) {
      const list = m.get(t.bookingId) || [];
      list.push(t);
      m.set(t.bookingId, list);
    }
    for (const list of m.values()) list.sort((a, b) => String(a.ticketNumber || a.id || "").localeCompare(String(b.ticketNumber || b.id || ""), undefined, { numeric: true }));
    return m;
  }, [data.tickets]);

  // The email on a member's orders — used when their profile has none.
  const orderEmailByUid = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of data.bookings) {
      if (b.userId && b.billingEmail && !m.has(b.userId)) m.set(b.userId, b.billingEmail);
    }
    return m;
  }, [data.bookings]);

  const eventById = useCallback((id: string) => eventMap.get(id), [eventMap]);
  const userById = useCallback((uid: string) => userMap.get(uid), [userMap]);
  const bookingById = useCallback((id: string) => bookingMap.get(id), [bookingMap]);
  const passesFor = useCallback((id: string) => passMap.get(id) || [], [passMap]);
  const peopleOnPass = useCallback(
    (p: TicketPass) => {
      const b = bookingMap.get(p.bookingId);
      return passPeople(p, peoplePerPass(b, eventMap.get(p.eventId || b?.eventId || "")));
    },
    [bookingMap, eventMap],
  );

  const authUserFor = useCallback((uid: string) => authUsers.get(uid), [authUsers]);

  const userEmail = useCallback(
    (u: UserProfile) => {
      if (u.email) return { email: u.email, source: "profile" as const, fromOrders: false };
      const login = authUsers.get(u.uid)?.email || "";
      if (login) return { email: login, source: "login" as const, fromOrders: false };
      const fromOrders = orderEmailByUid.get(u.uid) || "";
      return { email: fromOrders, source: fromOrders ? ("orders" as const) : ("" as const), fromOrders: !!fromOrders };
    },
    [authUsers, orderEmailByUid],
  );

  const signInMethodsFor = useCallback(
    (u: UserProfile) => {
      const providers = authUsers.get(u.uid)?.providers;
      if (providers?.length) {
        const names: Record<string, string> = { "google.com": "Google", "facebook.com": "Facebook", password: "Email", phone: "Phone", "apple.com": "Apple" };
        return [...new Set(providers.map((p) => names[p] || p))];
      }
      const guess = signInMethod(u);
      return guess ? [guess] : [];
    },
    [authUsers],
  );

  const customerFor = useCallback(
    (b: Booking): Customer => {
      const u = b.userId ? userMap.get(b.userId) : undefined;
      const email =
        b.billingEmail ||
        u?.email ||
        (b.userId ? authUsers.get(b.userId)?.email || orderEmailByUid.get(b.userId) : "") ||
        "";
      const name = realName(b.billingName) || realName(u?.name) || (email ? email.split("@")[0] : "") || "Unknown customer";
      return {
        name,
        email,
        phone: b.billingPhone || u?.phone || "",
        uid: b.userId || "",
        registered: !!u,
        photo: u?.profileImage,
      };
    },
    [userMap, authUsers, orderEmailByUid],
  );

  const eventInfo = useCallback(
    (eventId: string, b?: Booking): EventInfo => {
      const e = eventMap.get(eventId);
      if (e) {
        const ts = getEventTimestamp(e);
        return {
          id: eventId,
          title: e.title,
          date: eventDateLabel(e),
          time: e.time || "",
          venue: eventVenueLabel(e),
          image: e.image || e.bannerImage || "",
          category: e.category || "",
          timestamp: ts,
          upcoming: !isPastEvent(e),
          event: e,
        };
      }
      return {
        id: eventId,
        title: b?.eventTitle || (eventId ? `Removed event (${eventId})` : "Unknown event"),
        date: b?.eventDate || "",
        time: b?.eventTime || "",
        venue: b?.eventVenue || "",
        image: b?.eventImage || "",
        category: "",
        timestamp: null,
        upcoming: false,
      };
    },
    [eventMap],
  );

  const tierName = useCallback(
    (b: Booking) => b.tierName || tierDisplayName(b.tier || b.ticketType || "general", eventMap.get(b.eventId)),
    [eventMap],
  );

  // ---- money: every amount is shown in the currency picked at the top
  const setCurrency = useCallback((c: DisplayCurrency) => {
    setCurrencyState(c);
    try {
      localStorage.setItem(CURRENCY_KEY, c);
    } catch {
      /* storage unavailable — choice lasts until the page is closed */
    }
  }, []);
  const conv = useCallback((amount: number, from = "USD") => convertMoney(amount, from, currency), [currency]);
  const fmt = useCallback((amount: number, from = "USD") => money(convertMoney(amount, from, currency), currency), [currency]);

  const paidLabel = useCallback((b: Booking) => {
    if (b.paymentMethod === "complimentary") return "Complimentary";
    if (b.paymentMethod === "free") return b.promoCode ? `Free (code ${b.promoCode})` : "Free (100% code)";
    if (b.currency && b.currency !== "USD" && typeof b.amountLocal === "number") return money(b.amountLocal, b.currency);
    return money(Number(b.amount ?? b.pricePaid) || 0);
  }, []);
  // The price in the currency it was agreed in is exact; `amount` (USD) is rounded.
  const bookingValue = useCallback(
    (b: Booking) =>
      b.currency && typeof b.amountLocal === "number"
        ? convertMoney(b.amountLocal, b.currency, currency)
        : convertMoney(Number(b.amount ?? b.pricePaid) || 0, "USD", currency),
    [currency],
  );
  const amountLabel = useCallback(
    (b: Booking) =>
      b.paymentMethod === "complimentary" ? "Complimentary" : b.paymentMethod === "free" ? "Free (code)" : money(bookingValue(b), currency),
    [bookingValue, currency],
  );

  const ticketDataFor = useCallback(
    (b: Booking): TicketPrintData => {
      const info = eventInfo(b.eventId, b);
      const c = customerFor(b);
      const orderId = b.orderId || b.bookingNumber || b.id || "";
      return {
        eventTitle: info.title,
        category: info.category,
        date: info.date || "Date TBA",
        time: info.time,
        venue: info.venue,
        holderName: c.name,
        holderEmail: c.email,
        orderId,
        seat: ticketSeat(b),
        quantity: b.quantity || 1,
        tier: b.tier || b.ticketType || "general",
        tierName: tierName(b),
        code: orderId,
        image: info.image,
      };
    },
    [eventInfo, customerFor, tierName],
  );

  const clients = useMemo(() => {
    const map = new Map<string, Client>();
    const keyFor = (email: string, uid: string) => (email ? email.toLowerCase() : `uid:${uid}`);

    for (const u of data.users) {
      const { email } = userEmail(u);
      const key = keyFor(email, u.uid);
      map.set(key, {
        key,
        name: realName(u.name) || (email ? email.split("@")[0] : "Member"),
        email,
        phone: u.phone || "",
        uid: u.uid,
        registered: true,
        photo: u.profileImage,
        role: u.role,
        orders: [],
        tickets: 0,
        spentUsd: 0,
        lastOrderAt: "",
      });
    }
    // Members are also findable by uid, so their orders land on them.
    const byUid = new Map<string, Client>();
    for (const c of map.values()) if (c.uid) byUid.set(c.uid, c);

    for (const b of data.bookings) {
      const cust = customerFor(b);
      let client = (b.userId && byUid.get(b.userId)) || map.get(keyFor(cust.email, b.userId || b.id || ""));
      if (!client) {
        const key = keyFor(cust.email, b.userId || b.id || "");
        client = {
          key,
          name: cust.name,
          email: cust.email,
          phone: cust.phone,
          uid: "",
          registered: false,
          orders: [],
          tickets: 0,
          spentUsd: 0,
          lastOrderAt: "",
        };
        map.set(key, client);
      }
      client.orders.push(b);
      if (b.bookingStatus !== "cancelled") client.tickets += Number(b.quantity) || 1;
      if (b.paymentStatus === "paid") client.spentUsd += Number(b.amount ?? b.pricePaid) || 0;
      if (!client.phone && cust.phone) client.phone = cust.phone;
      if ((b.createdAt || "") > client.lastOrderAt) client.lastOrderAt = b.createdAt || "";
    }
    return [...map.values()].sort(
      (a, b) => (b.lastOrderAt || "").localeCompare(a.lastOrderAt || "") || a.name.localeCompare(b.name),
    );
  }, [data.users, data.bookings, userEmail, customerFor]);

  const analytics = useMemo(() => {
    let totalRevenue = 0;
    let revenue = 0;
    let totalTicketsSold = 0;
    let paidOrders = 0;
    for (const b of data.bookings) {
      if (b.paymentStatus === "paid") {
        paidOrders++;
        totalRevenue += Number(b.amount ?? b.pricePaid) || 0;
        revenue += bookingValue(b);
        totalTicketsSold += Number(b.quantity) || 1;
      }
    }
    if (totalTicketsSold === 0) totalTicketsSold = data.tickets.length;
    return { totalRevenue, revenue, totalTicketsSold, paidOrders };
  }, [data.bookings, data.tickets, bookingValue]);

  const me = auth.currentUser;
  const myProfile = me ? userMap.get(me.uid) : undefined;
  const admin = {
    uid: me?.uid || "",
    name: realName(myProfile?.name) || me?.displayName || accountEmail(me).split("@")[0] || "Admin",
    email: accountEmail(me),
    photo: myProfile?.profileImage || me?.photoURL || "",
  };

  const value: AdminCtx = {
    access,
    can,
    canOpen,
    data,
    loading,
    refreshing,
    wpLoading,
    reload,
    cardPayments,
    cardPaymentsStatus,
    cardPaymentsError,
    route,
    navigate,
    allEvents,
    eventById,
    eventInfo,
    userById,
    userEmail,
    authUserFor,
    signInMethodsFor,
    authStatus,
    authError,
    customerFor,
    bookingById,
    passesFor,
    peopleOnPass,
    tierName,
    amountLabel,
    paidLabel,
    bookingValue,
    currency,
    setCurrency,
    conv,
    fmt,
    clients,
    analytics,
    admin,
    onLogout,
    notify,
    fail,
    toasts,
    dismissToast,
    openBooking: setOpenBookingId,
    closeBooking: () => setOpenBookingId(null),
    openBookingId,
    printTicket,
    printData,
    ticketDataFor,
  };

  const notifier = useMemo(() => ({ notify, fail }), [notify, fail]);
  return (
    <Ctx.Provider value={value}>
      <NotifyContext.Provider value={notifier}>{children}</NotifyContext.Provider>
    </Ctx.Provider>
  );
}

/** "Google" / "Facebook" when a member's photo shows how they signed up. */
export function signInMethod(u: UserProfile): "Google" | "Facebook" | null {
  const img = u.profileImage || "";
  if (/googleusercontent\.com/i.test(img)) return "Google";
  if (/fbcdn\.net|facebook\.com|fbsbx\.com/i.test(img)) return "Facebook";
  return null;
}

/** A booking's package id ("vip", "standard-group"…), the key packages are counted by. */
export function tierKey(b: Booking): string {
  return b.tier || b.ticketType || "general";
}

/** Bookings newest first. */
export function byNewest(a: Booking, b: Booking): number {
  return (b.createdAt || "").localeCompare(a.createdAt || "");
}
