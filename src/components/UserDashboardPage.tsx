import React, { useState, useEffect, useMemo } from "react";
import {
  User,
  Ticket,
  Calendar,
  MapPin,
  Clock,
  CreditCard,
  Settings,
  ShieldCheck,
  LogOut,
  Heart,
  Compass,
  Sparkles,
  CheckCircle,
  Printer,
  Bell,
  Info,
  Mail,
  Phone,
  ArrowRight,
  Share2,
  Download,
} from "lucide-react";
import { EventItem, isListed, isPastEvent, tierDisplayName, ticketSeat, seatText, eventFromPrice } from "../types";
import { TwoStepSettings, isTwoStepCancel, useTwoStepGate, useTwoStepShown } from "./TwoStep";
import { motion, AnimatePresence } from "motion/react";
import {
  auth,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
} from "../firebase";
import {
  isUserBootstrappedAdmin,
  getUserProfile,
  createUserProfile,
  updateUserProfile,
  getBookings,
  getNotifications,
  SystemNotification,
} from "../services/backendService";
import ArtistHub from "./ArtistHub";
import TicketPrintSheet, { QrCode, TicketPrintData, printWhenReady } from "./TicketPrintSheet";
import brandMark from "../../assets/images/Favicon.png";
import { shareOrCopy } from "../share";
import { useLocalCurrency } from "../currency";
import { useSavedEvents } from "../savedEvents";
import { eventCities, eventSortTime } from "../eventDates";
import { AddToCalendar, DirectionsLink } from "./AddToCalendar";
import { downloadMyTicket } from "../services/organizerToolsService";
import { GlowField } from './Decor';
import { categoryLabel } from "../data";

const PLACEHOLDER_EVENT: EventItem = {
  id: "unknown",
  title: "Event details unavailable",
  image:
    "https://images.unsplash.com/photo-1470225620780-dba8ba36b745?q=80&w=800&auto=crop",
  category: "music",
  date: "TBA",
  location: "TBA",
  time: "TBA",
  price: 0,
  type: "upcoming",
};

interface UserDashboardPageProps {
  currentUser: { email: string; name: string; profileImage?: string } | null;
  allEvents: EventItem[];
  onLogout: () => void;
  onBackToHome: () => void;
  onViewShowDetail: (event: EventItem) => void;
  onExploreEvents: () => void;
  /** Optional deep link into a specific tab (e.g. "passes", "settings") */
  initialTab?: string;
}

interface PersonalBooking {
  id: string;
  event: EventItem;
  quantity: number;
  tier: string;
  bookingDate: string;
  orderId: string;
  seat: string;
  barCode: string;
  pricePaid: number;
  /** What was paid, in the currency it was paid in, e.g. "PKR 8,500". */
  paidLabel: string;
}

/** The amount as charged: local currency when the order recorded it, else USD. */
function paidLabelFor(item: any, usd: number): string {
  const cur = String(item?.currency || "").toUpperCase();
  const local = Number(item?.amountLocal);
  if (cur && local > 0) {
    if (cur === "PKR") return `PKR ${Math.round(local).toLocaleString()}`;
    const sym = cur === "GBP" ? "£" : cur === "USD" ? "$" : `${cur} `;
    return `${sym}${local.toFixed(2)}`;
  }
  return `$${(Number(usd) || 0).toFixed(2)}`;
}

type TabId =
  | "overview"
  | "passes"
  | "watchlist"
  | "billing"
  | "settings"
  | "admin"
  | "organizer"
  | "artist";

const overline = "text-[10px] font-bold tracking-[0.18em] uppercase";

const VALID_TABS: TabId[] = [
  "overview",
  "passes",
  "watchlist",
  "billing",
  "settings",
  "admin",
  "organizer",
  "artist",
];

export default function UserDashboardPage({
  currentUser,
  allEvents,
  onLogout,
  onBackToHome,
  onViewShowDetail,
  onExploreEvents,
  initialTab,
}: UserDashboardPageProps) {
  const [activeTab, setActiveTab] = useState<TabId>(
    initialTab && VALID_TABS.includes(initialTab as TabId)
      ? (initialTab as TabId)
      : "overview",
  );
  const { formatFrom, format } = useLocalCurrency();

  // Follow header-dropdown deep links while already on the dashboard
  useEffect(() => {
    if (initialTab && VALID_TABS.includes(initialTab as TabId)) {
      setActiveTab(initialTab as TabId);
    }
  }, [initialTab]);
  const [userRole, setUserRole] = useState<
    "admin" | "organizer" | "artist" | "user"
  >("user");
  const [userStatus, setUserStatus] = useState<"active" | "suspended">(
    "active",
  );

  // Profile settings
  const [profileName, setProfileName] = useState(currentUser?.name || "Guest");
  const [profileEmail, setProfileEmail] = useState(currentUser?.email || "");
  const [profilePhone, setProfilePhone] = useState("");
  const [profileCity, setProfileCity] = useState("London");
  const [profileImageUrl, setProfileImageUrl] = useState(
    currentUser?.profileImage || "",
  );
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState("");

  // Notification preferences
  const [emailAlerts, setEmailAlerts] = useState(true);
  const [smsAlerts, setSmsAlerts] = useState(false);
  const [artistUpdates, setArtistUpdates] = useState(true);

  // Password form
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const gate = useTwoStepGate();
  const twoStepShown = useTwoStepShown();

  // Ticket selected for download / print (rendered as a print-only sheet)
  const [printPass, setPrintPass] = useState<PersonalBooking | null>(null);

  // Saved events (the heart button): upcoming first, soonest first.
  const { savedIds, removeSaved } = useSavedEvents();
  const watchlist = useMemo(() => {
    const list = savedIds
      .map((id) => allEvents.find((e) => e.id === id))
      .filter((e): e is EventItem => !!e);
    const upcoming = list.filter((e) => !isPastEvent(e)).sort((a, b) => eventSortTime(a) - eventSortTime(b));
    return [...upcoming, ...list.filter((e) => isPastEvent(e))];
  }, [savedIds, allEvents]);
  const [userBookings, setUserBookings] = useState<PersonalBooking[]>([]);
  const [notifications, setNotifications] = useState<SystemNotification[]>([]);
  const [ticketView, setTicketView] = useState<"upcoming" | "past">("upcoming");

  // The event a booking is for. Bookings remember the event's title, date and
  // venue, so a ticket still shows the right show if the event is gone.
  const eventForBooking = (item: any): EventItem => {
    const found = allEvents.find((e) => e.id === item.eventId);
    if (found) return found;
    if (!item.eventTitle) return PLACEHOLDER_EVENT;
    return {
      ...PLACEHOLDER_EVENT,
      id: String(item.eventId || "unknown"),
      title: item.eventTitle,
      date: item.eventDate || "TBA",
      fullDate: item.eventDate || undefined,
      time: item.eventTime || "TBA",
      location: item.eventVenue || "TBA",
      image: item.eventImage || PLACEHOLDER_EVENT.image,
    };
  };

  // â”€â”€ DATA LOADING (unchanged behaviour) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });

    const loadUserData = async () => {
      const user = auth.currentUser;
      if (!user) {
        setUserBookings([]);
        return;
      }
      if (user.photoURL) setProfileImageUrl(user.photoURL);

      // 1. Profile from the backend
      try {
        const udata = await getUserProfile(user.uid);
        if (udata) {
          if (udata.name) setProfileName(udata.name);
          if (udata.email) setProfileEmail(udata.email);
          if (udata.phone) setProfilePhone(udata.phone);
          if (udata.city) setProfileCity(udata.city);
          if (udata.profileImage) setProfileImageUrl(udata.profileImage);
          if (udata.role) setUserRole(udata.role);
          if (udata.status) setUserStatus(udata.status);
        } else {
          const isBootAdmin = isUserBootstrappedAdmin(user.email);
          const defaultRole = isBootAdmin ? "admin" : "user";
          await createUserProfile(user.uid, {
            name: user.displayName || user.email?.split("@")[0] || "Member",
            email: user.email || user.providerData?.find((p) => p?.email)?.email || "",
            profileImage: user.photoURL || "",
            city: "London",
          });
          setUserRole(defaultRole);
          setUserStatus("active");
        }
      } catch (err) {
        console.error("Failed to load user profile:", err);
      }

      // Order confirmations and other account messages, newest first
      getNotifications(user.uid).then((list) => {
        setNotifications(
          list
            .slice()
            .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
            .slice(0, 5),
        );
      });

      // 2. Bookings for this user (the API scopes results by session), with localStorage fallback
      try {
        const bookingRows = await getBookings(user.uid);

        const loaded: PersonalBooking[] = [];
        bookingRows.forEach((item: any) => {
          const evt =
            eventForBooking(item);
          loaded.push({
            id: item.id,
            event: evt,
            quantity: item.quantity || 1,
            tier: item.tier || item.ticketType || "general",
            bookingDate: item.bookingDate || "Just now",
            orderId:
              item.orderId ||
              item.bookingNumber ||
              `JXB-${String(item.id).substring(0, 4).toUpperCase()}`,
            seat: ticketSeat(item),
            barCode: item.barCode || item.qrCode || "937284918231",
            pricePaid: item.pricePaid || item.amount || evt.price,
            paidLabel: paidLabelFor(item, item.pricePaid || item.amount || evt.price),
          });
        });

        if (loaded.length > 0) {
          setUserBookings(loaded);
        } else {
          let formattedLocal: PersonalBooking[] = [];
          try {
            const stored = localStorage.getItem("jazbaticket_bookings");
            if (stored) {
              const parsed = JSON.parse(stored);
              if (Array.isArray(parsed) && parsed.length > 0) {
                formattedLocal = parsed.map((item: any, index: number) => {
                  const evt =
                    eventForBooking(item);
                  return {
                    id: `bk-local-${index}`,
                    event: evt,
                    quantity: item.quantity || 1,
                    tier: item.tier || "general",
                    bookingDate: item.bookingDate || "Just now",
                    orderId: item.orderId || `JXB-LOCAL-${index}`,
                    seat: ticketSeat(item),
                    barCode:
                      item.barCode ||
                      Math.floor(
                        100000000000 + Math.random() * 900000000000,
                      ).toString(),
                    pricePaid: item.pricePaid || evt.price,
                    paidLabel: paidLabelFor(item, item.pricePaid || evt.price),
                  };
                });
              }
            }
          } catch (e) {
            console.error("Local storage lookup error:", e);
          }
          setUserBookings(formattedLocal);
        }
      } catch (err: any) {
        console.error("Failed to load user bookings:", err);
        setUserBookings([]);
      }
    };

    loadUserData();
  }, [currentUser, allEvents]);

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileName || !profileEmail) {
      setSaveError("Please enter a valid name and email address.");
      setSaveSuccess(false);
      return;
    }
    const user = auth.currentUser;
    if (!user) {
      setSaveError("You need to be signed in to update your profile.");
      return;
    }
    setSaveError("");
    try {
      await updateUserProfile(user.uid, {
        name: profileName,
        phone: profilePhone,
        city: profileCity,
      });
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 4000);
    } catch (err: any) {
      console.error("Save profile error:", err);
      setSaveError(
        err.message || "Could not save your changes. Please try again.",
      );
      setSaveSuccess(false);
    }
  };

  const handlePasswordResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordSuccess(false);
    if (!currentPassword) {
      setPasswordError("Enter your current password.");
      return;
    }
    if (newPassword.length < 6) {
      setPasswordError("Your new password needs at least 6 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("The passwords don't match.");
      return;
    }
    const user = auth.currentUser;
    if (!user || !user.email) {
      setPasswordError("You need to be signed in to change your password.");
      return;
    }
    setPasswordError("");
    setPasswordBusy(true);
    try {
      // Firebase requires a recent sign-in before a password change, so
      // re-authenticate with the current password first.
      const credential = EmailAuthProvider.credential(
        user.email,
        currentPassword,
      );
      await gate.run(() => reauthenticateWithCredential(user, credential));
      await updatePassword(user, newPassword);
      setPasswordSuccess(true);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setTimeout(() => setPasswordSuccess(false), 4000);
    } catch (err: any) {
      const code = err?.code || "";
      if (isTwoStepCancel(err)) {
        // closed the code prompt: nothing to report
      } else if (
        code === "auth/wrong-password" ||
        code === "auth/invalid-credential" ||
        code === "auth/invalid-login-credentials"
      ) {
        setPasswordError("Your current password is incorrect.");
      } else if (code === "auth/weak-password") {
        setPasswordError(
          "That new password is too weak — try something longer.",
        );
      } else if (code === "auth/too-many-requests") {
        setPasswordError(
          "Too many attempts. Please wait a few minutes and try again.",
        );
      } else {
        console.error("Password change error:", err);
        setPasswordError(
          "Could not update your password. Please sign out, sign back in, and try again.",
        );
      }
    } finally {
      setPasswordBusy(false);
    }
  };

  const handleRemoveFromWatchlist = (eventId: string) => removeSaved(eventId);

  // The same PDF ticket that's emailed; if it can't be fetched (offline,
  // older order), fall back to printing the ticket sheet.
  const [downloading, setDownloading] = useState("");
  const handleDownload = async (pass: PersonalBooking) => {
    setDownloading(pass.orderId);
    try {
      await downloadMyTicket(pass.orderId);
    } catch (err) {
      console.warn("PDF download failed, printing instead:", err);
      handlePrintTicket(pass);
    } finally {
      setDownloading("");
    }
  };

  // ── TICKET DOWNLOAD / PRINT — prints only the ticket sheet ──────
  const handlePrintTicket = (pass: PersonalBooking) => {
    setPrintPass(pass);
    // Give React a tick to mount the print sheet before opening the dialog
    setTimeout(printWhenReady, 120);
  };

  useEffect(() => {
    const clear = () => setPrintPass(null);
    window.addEventListener("afterprint", clear);
    return () => window.removeEventListener("afterprint", clear);
  }, []);

  const toPrintData = (pass: PersonalBooking): TicketPrintData => ({
    eventTitle: pass.event.title,
    category: pass.event.category,
    date:
      pass.event.fullDate || `${pass.event.date}, ${pass.event.year || "2026"}`,
    time: pass.event.time,
    venue: pass.event.location,
    holderName: profileName,
    holderEmail: profileEmail,
    orderId: pass.orderId,
    seat: pass.seat,
    quantity: pass.quantity,
    tier: pass.tier,
    tierName: tierDisplayName(pass.tier, pass.event),
    code: pass.orderId,
    image: pass.event.image,
  });

  // â”€â”€ SUSPENDED ACCOUNT â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  if (userStatus === "suspended") {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center p-6">
        <div className="bg-[#111111] border border-white/15 p-10 max-w-md w-full text-white">
          <ShieldCheck className="w-10 h-10 text-[#ffed00]" />
          <h2 className="font-display font-bold text-3xl leading-[0.95] mt-6">
            Account suspended
          </h2>
          <p className="text-sm text-white/70 mt-4 leading-relaxed">
            Your account has been suspended. If you think this is a mistake,
            contact our support team and we'll look into it right away.
          </p>
          <div className="border-t border-white/15 mt-6 pt-5 space-y-3 text-sm">
            <div>
              <span className={`${overline} text-white/50 block`}>
                Account ID
              </span>
              <span className="text-white/90 break-all">
                {auth.currentUser?.uid}
              </span>
            </div>
            <div>
              <span className={`${overline} text-white/50 block`}>Support</span>
              <span className="text-white/90">support@jazbatickets.com</span>
            </div>
          </div>
          <button
            onClick={onLogout}
            className="w-full mt-8 py-4 bg-[#ffed00] text-black text-sm font-bold cursor-pointer hover:bg-[#e6d200] transition-colors"
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  const totalPassesCount = userBookings.reduce(
    (sum, item) => sum + item.quantity,
    0,
  );
  const totalAmountSpent = userBookings.reduce(
    (sum, item) => sum + item.pricePaid,
    0,
  );
  // Tickets for shows still to come (soonest first) and for past shows.
  const upcomingPasses = useMemo(
    () => userBookings.filter((b) => !isPastEvent(b.event)).sort((a, b) => eventSortTime(a.event) - eventSortTime(b.event)),
    [userBookings],
  );
  const pastPasses = useMemo(
    () => userBookings.filter((b) => isPastEvent(b.event)).sort((a, b) => eventSortTime(b.event) - eventSortTime(a.event)),
    [userBookings],
  );
  const shownPasses = ticketView === "upcoming" ? upcomingPasses : pastPasses;
  const nextBooking = upcomingPasses[0];

  // "Picked for you": upcoming shows not yet booked, in the categories and
  // cities of what this person booked or saved, soonest first.
  const pickedForYou = useMemo(() => {
    const booked = new Set(userBookings.map((b) => b.event.id));
    const liked = [...userBookings.map((b) => b.event), ...watchlist];
    const cats = new Set(liked.map((e) => e.category));
    const cities = new Set(liked.flatMap((e) => eventCities(e)));
    return allEvents
      .filter((e) => isListed(e) && !isPastEvent(e) && !booked.has(e.id))
      .map((e) => ({
        e,
        score: (cats.has(e.category) ? 1 : 0) + (eventCities(e).some((c) => cities.has(c)) ? 2 : 0),
      }))
      .sort((a, b) => b.score - a.score || eventSortTime(a.e) - eventSortTime(b.e))
      .slice(0, 4)
      .map((r) => r.e);
  }, [allEvents, userBookings, watchlist]);

  const navItems: {
    id: TabId;
    label: string;
    icon: React.ElementType;
    count?: number;
    show: boolean;
  }[] = [
    { id: "overview", label: "Overview", icon: User, show: true },
    {
      id: "passes",
      label: "My tickets",
      icon: Ticket,
      count: userBookings.length,
      show: true,
    },
    {
      id: "watchlist",
      label: "Saved",
      icon: Heart,
      count: watchlist.length,
      show: true,
    },
    { id: "billing", label: "Orders & billing", icon: CreditCard, show: true },
    { id: "settings", label: "Account settings", icon: Settings, show: true },
    {
      id: "admin",
      label: "Admin console",
      icon: ShieldCheck,
      show: userRole === "admin",
    },
    {
      id: "organizer",
      label: "Organiser hub",
      icon: Calendar,
      show: userRole === "organizer",
    },
    {
      id: "artist",
      label: "Artist hub",
      icon: Sparkles,
      show: userRole === "artist",
    },
  ];

  const sectionHead = (title: string, sub: string) => (
    <div className="border-b border-black pb-4 mb-8">
      <h2 className="font-display font-bold text-2xl leading-[0.95]">
        {title}
      </h2>
      <p className="text-sm text-[#666] mt-2">{sub}</p>
    </div>
  );

  return (
    <div
      className="jz-page bg-white min-h-screen text-black pb-24"
      id="user-dashboard-wrapper"
    >
      {/* â”€â”€ HEADER — black band â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      <section className="bg-black text-white relative overflow-hidden">
        <GlowField tone="dark" />
        <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 py-14 jz-above">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-8">
            <div className="flex items-center gap-6">
              <div className="w-20 h-20 rounded-full bg-[#ffed00] text-black flex items-center justify-center shrink-0 overflow-hidden">
                {profileImageUrl ? (
                  <img
                    src={profileImageUrl}
                    alt={profileName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="font-display font-bold text-2xl uppercase">
                    {profileName.substring(0, 2)}
                  </span>
                )}
              </div>
              <div>
                <span className={`${overline} text-[#ffed00]`}>My account</span>
                <h1 className="font-display font-bold text-3xl sm:text-4xl md:text-5xl leading-[0.95] mt-2">
                  {profileName}
                </h1>
                <p className="text-white/60 text-sm mt-3">
                  {profileEmail} · {profileCity}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <button
                onClick={onBackToHome}
                className="h-12 px-6 bg-black text-white border border-white text-sm font-bold cursor-pointer hover:bg-white/10 transition-colors"
              >
                Browse events
              </button>
              <button
                onClick={onLogout}
                className="h-12 px-6 bg-white text-black text-sm font-bold cursor-pointer hover:bg-white/90 transition-colors flex items-center gap-2"
              >
                <LogOut className="w-4 h-4" /> Sign out
              </button>
            </div>
          </div>

          {/* Stats row — breathing room so values never touch the dividers */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-y-6 border-t border-white/15 mt-10 pt-8">
            {[
              { label: "Tickets held", value: totalPassesCount },
              { label: "Saved", value: watchlist.length },
              { label: "Total spent", value: format(totalAmountSpent) },
              { label: "Member status", value: "Active" },
            ].map((s) => (
              <div
                key={s.label}
                className="pr-4 sm:px-10 sm:first:pl-0 sm:border-r sm:border-white/15 sm:last:border-r-0"
              >
                <div className={`${overline} text-white/50`}>{s.label}</div>
                <div className="font-display font-bold text-2xl sm:text-3xl mt-2">
                  {s.value}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* â”€â”€ BODY — sidebar + content â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          {/* SIDEBAR NAV */}
          <aside className="lg:col-span-3 lg:sticky lg:top-[calc(80px+var(--promo-h,0px))]">
            <nav className="border border-[#e4e4e4]">
              {navItems
                .filter((n) => n.show)
                .map((item) => (
                  <button
                    key={item.id}
                    onClick={() => setActiveTab(item.id)}
                    className={`w-full flex items-center justify-between px-5 py-4 border-b border-[#f2f2f2] last:border-b-0 text-sm font-bold cursor-pointer transition-colors text-left ${
                      activeTab === item.id
                        ? "bg-black text-white"
                        : "bg-white text-black hover:bg-[#f7f7f7]"
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <item.icon className="w-4 h-4 shrink-0" />
                      {item.label}
                    </span>
                    {typeof item.count === "number" ? (
                      <span
                        className={`text-xs font-bold px-2 py-0.5 ${activeTab === item.id ? "bg-[#ffed00] text-black" : "bg-[#f2f2f2] text-black"}`}
                      >
                        {item.count}
                      </span>
                    ) : (
                      <ArrowRight className="w-4 h-4 opacity-40" />
                    )}
                  </button>
                ))}
            </nav>

            <div className="border border-[#e4e4e4] mt-6 p-5">
              <span className={`${overline} text-[#666]`}>Need help?</span>
              <p className="text-sm text-[#222] mt-2 leading-relaxed">
                Our support team is here Mon–Fri, 10:30am–5:30pm UK time.{" "}
                <strong className="font-bold">support@jazbatickets.com</strong>
              </p>
            </div>
          </aside>

          {/* CONTENT */}
          <main className="lg:col-span-9">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.18 }}
              >
                {/* â”€â”€ OVERVIEW â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
                {activeTab === "overview" && (
                  <div className="space-y-12">
                    {/* Next event / empty state */}
                    {nextBooking ? (
                      <div className="bg-black text-white p-8">
                        <span className={`${overline} text-[#ffed00]`}>
                          Your next event
                        </span>
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 mt-5">
                          <div className="flex gap-5 min-w-0">
                            <img
                              src={nextBooking.event.image}
                              alt={nextBooking.event.title}
                              referrerPolicy="no-referrer"
                              className="w-20 h-20 object-cover shrink-0"
                            />
                            <div className="min-w-0">
                              <h3 className="font-display font-bold text-2xl leading-[0.95] truncate">
                                {nextBooking.event.title}
                              </h3>
                              <div className="flex flex-wrap gap-x-5 gap-y-1 mt-3 text-sm text-white/70">
                                <span className="flex items-center gap-1.5">
                                  <Calendar className="w-3.5 h-3.5" />
                                  {nextBooking.event.fullDate ||
                                    `${nextBooking.event.date}, 2026`}
                                </span>
                                <span className="flex items-center gap-1.5">
                                  <Clock className="w-3.5 h-3.5" />
                                  {nextBooking.event.time}
                                </span>
                                <span className="flex items-center gap-1.5 truncate">
                                  <MapPin className="w-3.5 h-3.5" />
                                  {nextBooking.event.location}
                                </span>
                              </div>
                            </div>
                          </div>
                          <button
                            onClick={() => setActiveTab("passes")}
                            className="shrink-0 bg-[#ffed00] text-black px-6 py-3.5 text-sm font-bold cursor-pointer hover:bg-[#e6d200] transition-colors"
                          >
                            Show my ticket
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="border border-[#e4e4e4] p-10 text-center">
                        <Compass className="w-8 h-8 mx-auto" />
                        <h3 className="font-display font-bold text-2xl leading-[0.95] mt-4">
                          No tickets yet
                        </h3>
                        <p className="text-sm text-[#666] mt-2 max-w-sm mx-auto">
                          When you book a show, your tickets will live here —
                          ready to scan at the door.
                        </p>
                        <button
                          onClick={onExploreEvents}
                          className="mt-6 bg-black text-white px-6 py-3.5 text-sm font-bold cursor-pointer hover:bg-neutral-800 transition-colors"
                        >
                          Find your first event
                        </button>
                      </div>
                    )}

                    {/* Activity */}
                    <div>
                      {sectionHead(
                        "Latest activity",
                        "Your orders and account updates, newest first.",
                      )}
                      {notifications.length === 0 && (
                        <p className="text-sm text-[#666] border-t border-[#f2f2f2] py-6">
                          Nothing new yet. Order confirmations and account updates will appear here.
                        </p>
                      )}
                      <div className="border-t border-[#f2f2f2]">
                        {notifications.map((item) => ({
                          key: item.id || item.createdAt,
                          icon: /order|ticket|confirm/i.test(`${item.title} ${item.message}`) ? Ticket : Bell,
                          title: item.title,
                          body: item.message,
                          time: (() => {
                            const d = new Date(item.createdAt);
                            return isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
                          })(),
                        })).map((n) => (
                          <div
                            key={n.key}
                            className="flex items-start gap-4 py-5 border-b border-[#f2f2f2]"
                          >
                            <div className="w-10 h-10 bg-[#f7f7f7] flex items-center justify-center shrink-0">
                              <n.icon className="w-4.5 h-4.5" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-baseline justify-between gap-3">
                                <span className="font-bold text-sm">
                                  {n.title}
                                </span>
                                <span className="text-xs text-[#8a8a8a] shrink-0">
                                  {n.time}
                                </span>
                              </div>
                              <p className="text-sm text-[#666] mt-1">
                                {n.body}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Recommended */}
                    {pickedForYou.length > 0 && (
                    <div>
                      <div className="flex items-end justify-between border-b border-black pb-4 mb-8">
                        <div>
                          <h2 className="font-display font-bold text-2xl leading-[0.95]">
                            Picked for you
                          </h2>
                          <p className="text-sm text-[#666] mt-2">
                            Based on what you've booked and saved.
                          </p>
                        </div>
                        <button
                          onClick={onExploreEvents}
                          className="text-sm font-bold underline cursor-pointer shrink-0"
                        >
                          See all
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-[#f2f2f2] border border-[#f2f2f2]">
                        {pickedForYou.map((evt) => (
                          <div
                            key={evt.id}
                            className="bg-white p-5 flex items-center gap-4"
                          >
                            <img
                              src={evt.image}
                              alt={evt.title}
                              referrerPolicy="no-referrer"
                              className="w-16 h-16 object-cover shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <span className={`${overline} text-[#8a8a8a]`}>
                                {categoryLabel(evt.category)}
                              </span>
                              <h4 className="font-bold text-sm truncate mt-1">
                                {evt.title}
                              </h4>
                              <span className="text-sm text-[#666] mt-0.5 block">
                                From {formatFrom(eventFromPrice(evt), evt)} · {evt.date}
                              </span>
                            </div>
                            <button
                              onClick={() => onViewShowDetail(evt)}
                              className="w-10 h-10 border border-black flex items-center justify-center shrink-0 cursor-pointer hover:bg-[#f7f7f7] transition-colors"
                              title="View event"
                            >
                              <ArrowRight className="w-4 h-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                    )}
                  </div>
                )}

                {/* â”€â”€ TICKETS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
                {activeTab === "passes" && (
                  <div>
                    {sectionHead(
                      "My tickets",
                      "Show the QR code at the entrance — on screen or printed.",
                    )}

                    {userBookings.length > 0 && (
                      <div className="flex border border-black w-fit mb-8">
                        {([
                          { id: "upcoming", label: `Upcoming (${upcomingPasses.length})` },
                          { id: "past", label: `Past (${pastPasses.length})` },
                        ] as const).map((t) => (
                          <button
                            key={t.id}
                            onClick={() => setTicketView(t.id)}
                            className={`px-5 py-2.5 text-sm font-bold cursor-pointer transition-colors ${
                              ticketView === t.id ? "bg-black text-[#ffed00]" : "bg-white text-black hover:bg-[#f7f7f7]"
                            }`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {userBookings.length > 0 ? (
                      shownPasses.length === 0 ? (
                      <div className="border border-[#e4e4e4] py-12 text-center text-sm text-[#666]">
                        {ticketView === "upcoming"
                          ? "No upcoming tickets. Tickets for shows that have happened are under Past."
                          : "No past tickets yet."}
                      </div>
                      ) : (
                      <div className="space-y-8">
                        {shownPasses.map((pass) => (
                          <div
                            key={pass.id}
                            className="border-2 border-black flex flex-col md:flex-row"
                          >
                            {/* ── Main stub ── */}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-3 bg-black text-white px-6 py-3.5 flex-wrap">
                                <span className="flex items-center gap-2.5">
                                  <img
                                    src={brandMark}
                                    alt=""
                                    className="w-7 h-7 object-contain"
                                  />
                                  <span className="font-display font-bold text-sm tracking-[0.22em]">
                                    JAZBA TICKETS
                                  </span>
                                </span>
                                <span
                                  className={`${overline} bg-[#ffed00] text-black px-3 py-1.5`}
                                >
                                  {tierDisplayName(pass.tier, pass.event)}
                                </span>
                              </div>

                              <div className="p-6">
                                <span className={`${overline} text-[#8a8a8a]`}>
                                  {categoryLabel(pass.event.category)} · Order {pass.orderId}
                                </span>
                                <h4 className="font-display font-bold text-2xl leading-[0.95] mt-2 truncate">
                                  {pass.event.title}
                                </h4>

                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-5 border-t border-[#f2f2f2] mt-6 pt-5 text-sm">
                                  <div>
                                    <span
                                      className={`${overline} text-[#8a8a8a] block`}
                                    >
                                      Date
                                    </span>
                                    <span className="font-bold mt-1 block">
                                      {pass.event.fullDate ||
                                        `${pass.event.date}, ${pass.event.year || "2026"}`}
                                    </span>
                                  </div>
                                  <div>
                                    <span
                                      className={`${overline} text-[#8a8a8a] block`}
                                    >
                                      Time
                                    </span>
                                    <span className="font-bold mt-1 block">
                                      {pass.event.time}
                                    </span>
                                  </div>
                                  <div>
                                    <span
                                      className={`${overline} text-[#8a8a8a] block`}
                                    >
                                      Venue
                                    </span>
                                    <span
                                      className="font-bold mt-1 block truncate"
                                      title={pass.event.location}
                                    >
                                      {pass.event.location}
                                    </span>
                                  </div>
                                  <div>
                                    <span
                                      className={`${overline} text-[#8a8a8a] block`}
                                    >
                                      Ticket holder
                                    </span>
                                    <span className="font-bold mt-1 block truncate">
                                      {profileName}
                                    </span>
                                  </div>
                                  <div>
                                    <span
                                      className={`${overline} text-[#8a8a8a] block`}
                                    >
                                      Email
                                    </span>
                                    <span
                                      className="font-bold mt-1 block truncate"
                                      title={profileEmail}
                                    >
                                      {profileEmail}
                                    </span>
                                  </div>
                                  <div>
                                    <span
                                      className={`${overline} text-[#8a8a8a] block`}
                                    >
                                      {pass.seat ? "Seats" : "Admits"}
                                    </span>
                                    <span className="font-bold mt-1 block">
                                      {pass.seat
                                        ? `${seatText(pass.seat)} · ${pass.quantity}×`
                                        : `${pass.quantity}× · Standing`}
                                    </span>
                                  </div>
                                </div>

                                <div className="flex flex-wrap gap-3 mt-6">
                                  <button
                                    onClick={() => handleDownload(pass)}
                                    disabled={downloading === pass.orderId}
                                    className="jz-cta flex items-center gap-2 bg-black text-white px-5 py-2.5 text-sm font-bold cursor-pointer hover:bg-neutral-800 transition-colors disabled:opacity-60"
                                  >
                                    <Download className="w-4 h-4 jz-cta-icon text-[#ffed00]" />
                                    {downloading === pass.orderId ? "Preparing…" : "Download PDF"}
                                  </button>
                                  <button
                                    onClick={() => handlePrintTicket(pass)}
                                    className="flex items-center gap-2 bg-white text-black border border-black px-5 py-2.5 text-sm font-bold cursor-pointer hover:bg-[#f7f7f7] transition-colors"
                                  >
                                    <Printer className="w-4 h-4" /> Print
                                  </button>
                                  <button
                                    onClick={async () => {
                                      const result = await shareOrCopy({
                                        title: pass.event.title,
                                        text: `${pass.event.title} — ${pass.event.fullDate || pass.event.date}, ${pass.event.time} at ${pass.event.location}. Order ${pass.orderId}.`,
                                      });
                                      if (result === "copied")
                                        alert(
                                          "Ticket link copied to clipboard.",
                                        );
                                    }}
                                    className="flex items-center gap-2 bg-white text-black border border-black px-5 py-2.5 text-sm font-bold cursor-pointer hover:bg-[#f7f7f7] transition-colors"
                                  >
                                    <Share2 className="w-4 h-4" /> Share
                                  </button>
                                  {!isPastEvent(pass.event) && pass.event.id !== "unknown" && (
                                    <>
                                      <AddToCalendar event={pass.event} extras={{ orderId: pass.orderId }} />
                                      <DirectionsLink event={pass.event} />
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* ── Tear-off stub with the QR code the door scanner reads (the order number) ── */}
                            <div className="md:w-56 shrink-0 border-t-2 md:border-t-0 md:border-l-2 border-dashed border-black bg-[#f7f7f7] p-6 flex flex-row md:flex-col items-center justify-center gap-5 text-center">
                              <div className="bg-white p-2 border border-[#e4e4e4] shrink-0">
                                <QrCode value={pass.orderId} size={128} />
                              </div>
                              <div>
                                <span className="font-bold text-xs tracking-[0.2em] block">
                                  {pass.orderId}
                                </span>
                                <span
                                  className={`${overline} text-[#666] mt-2 flex items-center justify-center gap-1`}
                                >
                                  <CheckCircle className="w-3.5 h-3.5" /> Valid
                                  for entry
                                </span>
                                <span
                                  className={`${overline} text-black bg-[#ffed00] px-2.5 py-1 inline-block mt-3`}
                                >
                                  Admit {pass.quantity}
                                </span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                      )
                    ) : (
                      <div className="border border-[#e4e4e4] py-16 text-center">
                        <Compass className="w-8 h-8 mx-auto" />
                        <h4 className="font-display font-bold text-xl mt-4">
                          No tickets yet
                        </h4>
                        <p className="text-sm text-[#666] mt-2">
                          Book an event and your tickets will appear here.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* â”€â”€ WATCHLIST â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
                {activeTab === "watchlist" && (
                  <div>
                    {sectionHead(
                      "Saved events",
                      "Events you saved with the heart button, on this device. Book before they sell out.",
                    )}

                    {watchlist.length > 0 ? (
                      <div className="border-t border-[#f2f2f2]">
                        {watchlist.map((show) => (
                          <div
                            key={show.id}
                            className="flex items-center gap-5 py-5 border-b border-[#f2f2f2]"
                          >
                            <img
                              src={show.image}
                              alt={show.title}
                              referrerPolicy="no-referrer"
                              className="w-16 h-16 object-cover shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <span className={`${overline} text-[#8a8a8a]`}>
                                {categoryLabel(show.category)}
                              </span>
                              <h4 className="font-bold text-base truncate mt-0.5">
                                {show.title}
                              </h4>
                              <span className="text-sm text-[#666]">
                                {isPastEvent(show) ? `Ended · ${show.fullDate || show.date}` : `From ${formatFrom(eventFromPrice(show), show)} · ${show.fullDate || show.date}`}
                              </span>
                            </div>
                            <div className="flex gap-2 shrink-0">
                              <button
                                onClick={() => onViewShowDetail(show)}
                                className="bg-black text-white px-4 py-2 text-sm font-bold cursor-pointer hover:bg-neutral-800 transition-colors"
                              >
                                {isPastEvent(show) ? "View" : "Book"}
                              </button>
                              <button
                                onClick={() =>
                                  handleRemoveFromWatchlist(show.id)
                                }
                                className="bg-white text-black border border-[#e4e4e4] px-4 py-2 text-sm font-bold cursor-pointer hover:border-black transition-colors"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="border border-[#e4e4e4] py-16 text-center">
                        <Heart className="w-8 h-8 mx-auto" />
                        <h4 className="font-display font-bold text-xl mt-4">
                          Nothing saved yet
                        </h4>
                        <p className="text-sm text-[#666] mt-2 max-w-sm mx-auto">
                          Tap the heart on any event to track it here.
                        </p>
                        <button
                          onClick={onExploreEvents}
                          className="mt-6 bg-black text-white px-6 py-3 text-sm font-bold cursor-pointer hover:bg-neutral-800 transition-colors"
                        >
                          Browse events
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* â”€â”€ BILLING â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
                {activeTab === "billing" && (
                  <div>
                    {sectionHead(
                      "Orders & billing",
                      "Every order with its receipt — UK bookings include 20% VAT.",
                    )}

                    <div className="overflow-x-auto border border-[#e4e4e4]">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-black">
                            <th className={`${overline} text-[#666] py-4 px-5`}>
                              Order
                            </th>
                            <th className={`${overline} text-[#666] py-4 px-5`}>
                              Event
                            </th>
                            <th
                              className={`${overline} text-[#666] py-4 px-5 text-center`}
                            >
                              Qty
                            </th>
                            <th
                              className={`${overline} text-[#666] py-4 px-5 text-right`}
                            >
                              Amount
                            </th>
                            <th
                              className={`${overline} text-[#666] py-4 px-5 text-center`}
                            >
                              Status
                            </th>
                            <th
                              className={`${overline} text-[#666] py-4 px-5 text-right`}
                            >
                              Date
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {userBookings.length > 0 ? (
                            userBookings.map((bk) => (
                              <tr
                                key={bk.id}
                                className="border-b border-[#f2f2f2] last:border-b-0 hover:bg-[#f7f7f7] transition-colors"
                              >
                                <td className="py-4 px-5 font-bold">
                                  {bk.orderId}
                                </td>
                                <td className="py-4 px-5">
                                  <span className="font-bold block truncate max-w-[200px]">
                                    {bk.event.title}
                                  </span>
                                  <span className="text-xs text-[#8a8a8a]">
                                    {tierDisplayName(bk.tier, bk.event)}
                                  </span>
                                </td>
                                <td className="py-4 px-5 text-center">
                                  {bk.quantity}
                                </td>
                                <td className="py-4 px-5 text-right font-bold">
                                  {bk.paidLabel}
                                </td>
                                <td className="py-4 px-5 text-center">
                                  <span className="inline-block text-xs font-bold border border-[#e4e4e4] px-2.5 py-1">
                                    Paid
                                  </span>
                                </td>
                                <td className="py-4 px-5 text-right text-[#666]">
                                  {bk.bookingDate}
                                </td>
                              </tr>
                            ))
                          ) : (
                            <tr>
                              <td
                                colSpan={6}
                                className="py-10 px-5 text-center text-[#666]"
                              >
                                No orders yet — your receipts will appear here
                                after your first booking.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    <div className="bg-[#f7f7f7] p-5 mt-6">
                      <span className={`${overline} text-[#666]`}>
                        Billing notes
                      </span>
                      <p className="text-sm text-[#222] mt-2 leading-relaxed">
                        Need a VAT invoice or a business account? Email{" "}
                        <strong className="font-bold">
                          support@jazbatickets.com
                        </strong>{" "}
                        with your order number.
                      </p>
                    </div>
                  </div>
                )}

                {/* â”€â”€ SETTINGS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
                {activeTab === "settings" && (
                  <div className="space-y-14">
                    {/* Profile */}
                    <div>
                      {sectionHead(
                        "Profile",
                        "Your name, contact details and home city.",
                      )}

                      <form onSubmit={handleProfileSave}>
                        {saveSuccess && (
                          <div className="flex items-center gap-2 bg-[#f7f7f7] border border-[#e4e4e4] p-4 text-sm font-bold mb-6">
                            <CheckCircle className="w-4 h-4 shrink-0" /> Profile
                            saved.
                          </div>
                        )}
                        {saveError && (
                          <div className="flex items-center gap-2 border border-[#be6464] text-[#be6464] p-4 text-sm font-bold mb-6">
                            <Info className="w-4 h-4 shrink-0" /> {saveError}
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-6">
                          {[
                            {
                              label: "Full name",
                              icon: User,
                              value: profileName,
                              set: setProfileName,
                              type: "text",
                              ph: "Your name",
                            },
                            {
                              label: "Email address",
                              icon: Mail,
                              value: profileEmail,
                              set: setProfileEmail,
                              type: "email",
                              ph: "you@example.com",
                            },
                            {
                              label: "Phone",
                              icon: Phone,
                              value: profilePhone,
                              set: setProfilePhone,
                              type: "tel",
                              ph: "+44 …",
                            },
                            {
                              label: "City",
                              icon: MapPin,
                              value: profileCity,
                              set: setProfileCity,
                              type: "text",
                              ph: "London",
                            },
                          ].map((f) => (
                            <div key={f.label}>
                              <label
                                className={`${overline} text-[#666] block mb-2`}
                              >
                                {f.label}
                              </label>
                              <div className="flex items-center gap-3">
                                <f.icon className="w-4 h-4 text-[#8a8a8a] shrink-0" />
                                <input
                                  type={f.type}
                                  value={f.value}
                                  onChange={(e) => f.set(e.target.value)}
                                  placeholder={f.ph}
                                  className="w-full bg-white px-0 py-2.5 text-base text-black placeholder-[#8a8a8a]"
                                />
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Notifications */}
                        <div className="border-t border-[#f2f2f2] mt-10 pt-8">
                          <h3 className="font-display font-bold text-lg">
                            Notifications
                          </h3>
                          <div className="mt-5 space-y-5">
                            {[
                              {
                                label: "Order confirmations & receipts",
                                note: "Email your tickets and receipt after every booking.",
                                checked: emailAlerts,
                                set: setEmailAlerts,
                              },
                              {
                                label: "SMS event reminders",
                                note: "A text when doors open on show day.",
                                checked: smsAlerts,
                                set: setSmsAlerts,
                              },
                              {
                                label: "Artist announcements",
                                note: "New tour dates from artists you follow.",
                                checked: artistUpdates,
                                set: setArtistUpdates,
                              },
                            ].map((p) => (
                              <label
                                key={p.label}
                                className="flex items-start gap-3 cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={p.checked}
                                  onChange={() => p.set(!p.checked)}
                                  className="w-4 h-4 mt-0.5"
                                />
                                <span>
                                  <span className="font-bold text-sm block">
                                    {p.label}
                                  </span>
                                  <span className="text-sm text-[#666]">
                                    {p.note}
                                  </span>
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>

                        <button
                          type="submit"
                          className="mt-8 bg-[#ffed00] text-black px-8 py-3.5 text-sm font-bold cursor-pointer hover:bg-[#e6d200] transition-colors"
                        >
                          Save changes
                        </button>
                      </form>
                    </div>

                    {/* Password */}
                    <div>
                      {sectionHead(
                        "Password",
                        "Use a strong, unique password to keep your account secure.",
                      )}

                      <form onSubmit={handlePasswordResetSubmit}>
                        {passwordSuccess && (
                          <div className="flex items-center gap-2 bg-[#f7f7f7] border border-[#e4e4e4] p-4 text-sm font-bold mb-6">
                            <CheckCircle className="w-4 h-4 shrink-0" />{" "}
                            Password changed.
                          </div>
                        )}
                        {passwordError && (
                          <div className="flex items-center gap-2 border border-[#be6464] text-[#be6464] p-4 text-sm font-bold mb-6">
                            <Info className="w-4 h-4 shrink-0" />{" "}
                            {passwordError}
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-8 gap-y-6">
                          <div>
                            <label
                              className={`${overline} text-[#666] block mb-2`}
                            >
                              Current password
                            </label>
                            <input
                              type="password"
                              value={currentPassword}
                              onChange={(e) =>
                                setCurrentPassword(e.target.value)
                              }
                              placeholder="••••••••"
                              className="w-full bg-white px-0 py-2.5 text-base text-black placeholder-[#8a8a8a]"
                            />
                          </div>
                          <div>
                            <label
                              className={`${overline} text-[#666] block mb-2`}
                            >
                              New password
                            </label>
                            <input
                              type="password"
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              placeholder="Min. 6 characters"
                              className="w-full bg-white px-0 py-2.5 text-base text-black placeholder-[#8a8a8a]"
                            />
                          </div>
                          <div>
                            <label
                              className={`${overline} text-[#666] block mb-2`}
                            >
                              Confirm new password
                            </label>
                            <input
                              type="password"
                              value={confirmPassword}
                              onChange={(e) =>
                                setConfirmPassword(e.target.value)
                              }
                              placeholder="Repeat new password"
                              className="w-full bg-white px-0 py-2.5 text-base text-black placeholder-[#8a8a8a]"
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={passwordBusy}
                          className="mt-8 bg-black text-white px-8 py-3.5 text-sm font-bold cursor-pointer hover:bg-neutral-800 transition-colors disabled:opacity-50"
                        >
                          {passwordBusy ? "Updating…" : "Update password"}
                        </button>
                      </form>
                    </div>

                    {gate.prompt}

                    {/* Two-step sign-in (once it's switched on for the site) */}
                    {twoStepShown && (
                      <div>
                        {sectionHead(
                          "Two-step sign-in",
                          "A code from an authenticator app as well as your password.",
                        )}
                        <TwoStepSettings siteHint="Email info@jazbatickets.com and we’ll switch it on." />
                      </div>
                    )}
                  </div>
                )}

                {/* â”€â”€ ROLE HUBS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
                {activeTab === "admin" && userRole === "admin" && (
                  <div>
                    {sectionHead(
                      "Admin console",
                      "Tickets, clients, events, artists, users and revenue — all managed in the admin portal.",
                    )}
                    <div className="bg-black text-white p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
                      <div>
                        <span className={`${overline} text-[#ffed00]`}>Administrator</span>
                        <p className="font-display font-bold text-2xl leading-tight mt-2">
                          Open the admin portal
                        </p>
                        <p className="text-sm text-white/60 mt-2 max-w-md">
                          Issue and email tickets, check guests in, manage
                          artists and events, and see every order in one
                          dashboard.
                        </p>
                      </div>
                      <a
                        href="/admin"
                        className="inline-flex items-center justify-center gap-2 bg-[#ffed00] hover:bg-[#e6d200] text-black font-bold text-sm px-6 py-3.5 shrink-0"
                      >
                        Go to admin portal <ArrowRight className="w-4 h-4" />
                      </a>
                    </div>
                  </div>
                )}
                {activeTab === "organizer" && userRole === "organizer" && (
                  <div>
                    {sectionHead(
                      "Organiser portal",
                      "Your events, sales, attendees and organiser profile live in the organiser portal.",
                    )}
                    <div className="bg-black text-white p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
                      <div>
                        <span className={`${overline} text-[#ffed00]`}>Organiser</span>
                        <p className="font-display font-bold text-2xl leading-tight mt-2">
                          Open the organiser portal
                        </p>
                        <p className="text-sm text-white/60 mt-2 max-w-md">
                          Create events, follow ticket sales, download your
                          attendee list and update your public page.
                        </p>
                      </div>
                      <a
                        href="/organizer"
                        className="inline-flex items-center justify-center gap-2 bg-[#ffed00] hover:bg-[#e6d200] text-black font-bold text-sm px-6 py-3.5 shrink-0"
                      >
                        Go to organiser portal <ArrowRight className="w-4 h-4" />
                      </a>
                    </div>
                  </div>
                )}
                {activeTab === "artist" && userRole === "artist" && (
                  <ArtistHub />
                )}
              </motion.div>
            </AnimatePresence>
          </main>
        </div>
      </div>

      {/* Print-only sheet — mounted while a ticket download/print is active */}
      {printPass && <TicketPrintSheet ticket={toPrintData(printPass)} />}
    </div>
  );
}
