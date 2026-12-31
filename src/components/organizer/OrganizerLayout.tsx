import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Building2, CalendarDays, ChartNoAxesColumn, ChevronDown, ChevronsLeft, ChevronsRight, CircleCheck, CircleX, Contact, CreditCard, ExternalLink, Eye, House, Images, Inbox, LifeBuoy, LogOut,
  Megaphone, Menu, Plus, RefreshCw, ScanLine, Settings, ShoppingBag, TicketPlus, X,
} from "lucide-react";
import brandMark from "../../../assets/images/Favicon.png";
import { Avatar, CurrencyTabs, overline } from "../admin/ui";
import { useOrg } from "./OrganizerContext";
import { stopActing } from "./acting";

interface NavPage {
  label: string;
  to: string;
  section: string;
  count?: number;
}
interface NavItem {
  id: string;
  label: string;
  icon: React.ElementType;
  count?: number;
  /** One page, or several shown under the item while it's open. */
  pages: NavPage[];
}
interface NavGroup {
  heading?: string;
  items: NavItem[];
}

const SIDEBAR_KEY = "jz_org_sidebar_collapsed";
const readCollapsed = () => {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === "1";
  } catch {
    return false;
  }
};

const PAGE_TITLES: Record<string, string> = {
  dashboard: "Home",
  events: "Events",
  orders: "Orders",
  "door-staff": "Check-in",
  codes: "Discount codes",
  waitlist: "Waitlist",
  reports: "Reports",
  payouts: "Finance",
  customers: "Customers",
  issue: "Guest tickets",
  requests: "Requests",
  media: "Media library",
  profile: "Organiser profile",
  account: "Account settings",
  activity: "Activity log",
};
const SUB_TITLES: Record<string, string> = { "events/new": "Create event", "events/edit": "Edit", "events/view": "Manage event" };

/** The organiser portal's frame: the same menu and top bar as the admin
 *  portal, holding only an organiser's own pages. */
export default function OrganizerLayout({ children }: { children: React.ReactNode }) {
  const { route, navigate, org, me, user, onLogout, toasts, dismissToast, reload, reportLoading, eventsLoading, actingAsAdmin, report, currency, setCurrency } = useOrg();
  const [pinned, setPinned] = useState(readCollapsed);
  // Running or editing an event has its own menu on the left: this one makes
  // room for it (it can still be opened there).
  const focus = route.section === "events" && !!route.sub;
  const [openInFocus, setOpenInFocus] = useState(false);
  const collapsed = focus ? !openInFocus : pinned;
  const [mobileOpen, setMobileOpen] = useState(false);
  useEffect(() => setMobileOpen(false), [route]);

  // The same soft look as the admin portal (index.css, section 9).
  useLayoutEffect(() => {
    document.body.classList.add("jz-soft");
    return () => document.body.classList.remove("jz-soft");
  }, []);

  const toggleCollapsed = () => {
    if (focus) return setOpenInFocus((v) => !v);
    setPinned(!pinned);
    try {
      localStorage.setItem(SIDEBAR_KEY, pinned ? "0" : "1");
    } catch {
      /* storage unavailable: just isn't remembered */
    }
  };

  const waiting = (report?.waitlist || []).filter((w) => w.status !== "notified").length;
  const page = (id: string, label: string, icon: React.ElementType, to: string, section = id): NavItem => ({ id, label, icon, pages: [{ label, to, section }] });
  const nav: NavGroup[] = [
    {
      items: [
        page("home", "Home", House, "/organizer", "dashboard"),
        page("events", "Events", CalendarDays, "/organizer/events"),
        page("orders", "Orders", ShoppingBag, "/organizer/orders"),
        page("check-in", "Check-in", ScanLine, "/organizer/door-staff", "door-staff"),
        {
          id: "marketing",
          label: "Marketing",
          icon: Megaphone,
          count: waiting,
          pages: [
            { label: "Discount codes", to: "/organizer/codes", section: "codes" },
            { label: "Waitlist", to: "/organizer/waitlist", section: "waitlist", count: waiting },
          ],
        },
        page("reports", "Reports", ChartNoAxesColumn, "/organizer/reports"),
        page("finance", "Finance", CreditCard, "/organizer/payouts", "payouts"),
      ],
    },
    {
      heading: "Tools",
      items: [
        page("customers", "Customers", Contact, "/organizer/customers"),
        page("issue", "Guest tickets", TicketPlus, "/organizer/issue"),
        page("requests", "Requests", Inbox, "/organizer/requests"),
        page("media", "Media library", Images, "/organizer/media"),
      ],
    },
    {
      heading: "Account",
      items: [
        page("profile", "Organiser profile", Building2, "/organizer/profile"),
        {
          id: "settings",
          label: "Settings",
          icon: Settings,
          pages: [
            { label: "Account settings", to: "/organizer/account", section: "account" },
            { label: "Activity log", to: "/organizer/activity", section: "activity" },
          ],
        },
      ],
    },
  ];

  const { section, sub } = route;
  const isPageActive = (p: NavPage) => p.section === section;
  const activeItem = nav.flatMap((g) => g.items).find((i) => i.pages.some(isPageActive))?.id || "home";

  const go = (e: React.MouseEvent, to: string) => {
    // Let ctrl/cmd-click open a new tab like a normal link.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
    e.preventDefault();
    navigate(to);
  };

  const renderNav = (isCollapsed: boolean) => (
    <nav className={`flex-1 py-3 ${isCollapsed ? "overflow-visible" : "overflow-y-auto"}`}>
      {nav.map((group, gi) => (
        <div key={gi} className={gi > 0 ? "mt-4" : ""}>
          {group.heading &&
            (isCollapsed ? (
              <div className="mx-4 mb-2 h-px bg-white/10" />
            ) : (
              <span className={`${overline} text-white/60 block px-6 mb-1.5`}>{group.heading}</span>
            ))}
          {group.items.map((item) => {
            const active = activeItem === item.id;
            const to = item.pages[0].to;
            const Icon = item.icon;
            return (
              <div key={item.id} className="relative group/nav">
                <a
                  href={to}
                  onClick={(e) => go(e, to)}
                  className={`flex items-center gap-3 h-10 text-sm font-bold rounded-full transition-colors ${
                    isCollapsed ? "justify-center mx-3" : "px-3 mx-3"
                  } ${
                    active
                      ? "bg-[#ffed00] text-black"
                      : "text-white/70 hover:text-white hover:bg-white/[0.07]"
                  }`}
                  aria-current={active ? "page" : undefined}
                  aria-label={item.label}
                >
                  <Icon className="w-[18px] h-[18px] shrink-0" />
                  {!isCollapsed && (
                    <>
                      <span className="flex-1 truncate">{item.label}</span>
                      {typeof item.count === "number" && item.count > 0 && (
                        <span
                          className={`text-xs leading-none px-1.5 py-1 ${
                            active ? "bg-black text-[#ffed00]" : "bg-[#ffed00] text-black"
                          }`}
                        >
                          {item.count}
                        </span>
                      )}
                    </>
                  )}
                </a>

                {/* Expanded: the active section shows its sub-pages inline */}
                {!isCollapsed && active && item.pages.length > 1 && (
                  <div className="py-1.5">
                    {item.pages.map((c) => (
                      <a
                        key={c.to}
                        href={c.to}
                        onClick={(e) => go(e, c.to)}
                        className={`flex items-center gap-2 pl-[54px] pr-6 py-2 text-[13px] font-bold transition-colors ${
                          isPageActive(c) ? "text-white" : "text-white/70 hover:text-white"
                        }`}
                      >
                        {isPageActive(c) && <span className="w-1.5 h-1.5 bg-[#ffed00] -ml-3.5" />}
                        {c.label}{c.count ? <span className="ml-auto text-xs px-1.5 bg-[#ffed00] text-black">{c.count}</span> : null}
                      </a>
                    ))}
                  </div>
                )}

                {/* Collapsed: hover flyout with the label and sub-pages */}
                {isCollapsed && (
                  <div className="hidden group-hover/nav:block absolute left-full top-0 z-50 pl-1">
                    <div className="bg-black border border-white/15 min-w-[190px] py-1.5">
                      <a
                        href={to}
                        onClick={(e) => go(e, to)}
                        className="block px-4 py-2 text-[13px] font-bold text-white hover:text-[#ffed00]"
                      >
                        {item.label}
                        {typeof item.count === "number" && item.count > 0 && (
                          <span className="ml-2 text-[10px] text-white/50">{item.count}</span>
                        )}
                      </a>
                      {item.pages.length > 1 && item.pages.map((c) => (
                        <a
                          key={c.to}
                          href={c.to}
                          onClick={(e) => go(e, c.to)}
                          className={`block px-4 py-1.5 text-[12px] font-bold ${
                            isPageActive(c) ? "text-[#ffed00]" : "text-white/60 hover:text-white"
                          }`}
                        >
                          {c.label}
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </nav>
  );

  const brand = (isCollapsed: boolean) => (
      <a href="/organizer" onClick={(e) => go(e, "/organizer")} className={`flex items-center gap-3 h-16 shrink-0 ${isCollapsed ? "justify-center" : "px-5"}`}>
        <img src={brandMark} alt="Jazba Tickets" className="w-8 h-8 object-contain shrink-0" />
        {!isCollapsed && (
          <span className="min-w-0">
            <span className="font-display font-bold text-sm block leading-none text-white">Jazba Tickets</span>
            <span className={`${overline} text-[#ffed00] block mt-1.5 text-[9px]`}>Organiser portal</span>
          </span>
        )}
      </a>
  );
  const company = (
    <div className="px-5 pt-3 pb-2 flex items-center gap-3 shrink-0">
      <Avatar src={org.logoUrl} name={org.companyName || "?"} size={32} square />
      <p className="text-[13px] font-bold text-white truncate min-w-0">{org.companyName}</p>
    </div>
  );

  const publicPage = `/organizers/${encodeURIComponent(org.id || user.uid)}`;
  const footLink = (isCollapsed: boolean) => `w-full flex items-center gap-3 h-10 text-[12px] font-bold text-white/70 hover:text-white cursor-pointer ${isCollapsed ? "justify-center" : "px-5"}`;
  const foot = (isCollapsed: boolean) => (
      <a href="mailto:info@jazbatickets.com" className={footLink(isCollapsed)} title="Help: info@jazbatickets.com">
        <LifeBuoy className="w-4 h-4 shrink-0" /> {!isCollapsed && "Help: info@jazbatickets.com"}
      </a>
  );

  const sectionTitle = PAGE_TITLES[section] || "Home";
  const subTitle = sub ? SUB_TITLES[`${section}/${sub}`] || "" : "";
  const person = { name: me?.name || user.displayName || user.email || "Account", email: user.email || me?.email || "", photo: me?.profileImage || user.photoURL || "" };
  const busy = reportLoading || eventsLoading;

  return (
    <div className="min-h-screen text-black" id="organizer-portal-root">
      <header className="jz-adm-bar sticky top-0 z-50 h-16 flex items-center gap-2 sm:gap-3 pr-3 sm:pr-5 pl-3 lg:pl-0 text-white">
        <button type="button" onClick={() => setMobileOpen(true)} className="lg:hidden w-9 h-9 flex items-center justify-center bg-white/10 hover:bg-white/20 cursor-pointer shrink-0" aria-label="Open menu">
          <Menu className="w-4 h-4" />
        </button>
        <div className={`hidden lg:block shrink-0 ${collapsed ? "w-[60px]" : "w-[236px]"} transition-[width] duration-200`}>{brand(collapsed)}</div>
        <button
          type="button"
          onClick={toggleCollapsed}
          className="hidden lg:flex w-9 h-9 items-center justify-center text-white/70 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
          aria-label={collapsed ? "Expand menu" : "Collapse menu"}
          title={collapsed ? "Expand menu" : "Collapse menu"}
        >
          {collapsed ? <ChevronsRight className="w-4 h-4" /> : <ChevronsLeft className="w-4 h-4" />}
        </button>
        <div className="min-w-0 hidden sm:flex items-center gap-2 text-sm">
          <span className="text-white/70 font-bold">Organiser</span>
          <span className="text-white/35">/</span>
          {subTitle ? (
            <>
              <a href={`/organizer/${section}`} onClick={(e) => go(e, `/organizer/${section}`)} className="text-white/70 font-bold hover:text-white truncate">{sectionTitle}</a>
              <span className="text-white/35">/</span>
              <span className="font-bold text-white truncate">{subTitle}</span>
            </>
          ) : (
            <span className="font-bold text-white truncate">{sectionTitle}</span>
          )}
        </div>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <CurrencyTabs value={currency} onChange={setCurrency} />
          <button type="button" onClick={() => reload()} disabled={busy} className="w-9 h-9 flex items-center justify-center text-white/85 hover:bg-white/10 cursor-pointer disabled:cursor-default" title="Refresh" aria-label="Refresh">
            <RefreshCw className={`w-4 h-4 ${busy ? "animate-spin" : ""}`} />
          </button>
          <a href="/organizer/events/new" onClick={(e) => go(e, "/organizer/events/new")} aria-label="Create event" className="inline-flex items-center gap-1.5 h-9 px-3 bg-[#ffed00] hover:bg-[#e6d200] text-black text-xs font-bold">
            <Plus className="w-4 h-4" /> <span className="hidden sm:inline">Create event</span>
          </a>
          <AccountMenu person={person} publicPage={publicPage} onLogout={onLogout} onSettings={() => navigate("/organizer/account")} />
        </div>
      </header>
      <div className="flex">
      <aside className={`hidden lg:flex flex-col text-white sticky top-16 h-[calc(100vh-4rem)] shrink-0 z-40 transition-[width] duration-200 ${collapsed ? "w-[72px]" : "w-[248px]"}`}>
        {!collapsed && company}
        {renderNav(collapsed)}
        <div className="border-t border-white/10 shrink-0">
          {foot(collapsed)}
          <button type="button" onClick={toggleCollapsed} className={footLink(collapsed)} title={collapsed ? "Expand menu" : "Collapse menu"}>
            {collapsed ? <ChevronsRight className="w-4 h-4" /> : <ChevronsLeft className="w-4 h-4" />} {!collapsed && "Collapse menu"}
          </button>
        </div>
      </aside>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-[60] flex">
          <div className="absolute inset-0 bg-black/50 jz-admin-fade" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-[264px] max-w-[85vw] h-full bg-black text-white flex flex-col jz-admin-slide-left">
            <button type="button" onClick={() => setMobileOpen(false)} aria-label="Close menu" className="absolute right-2 top-3.5 w-9 h-9 flex items-center justify-center text-white/70 hover:text-white cursor-pointer z-10">
              <X className="w-5 h-5" />
            </button>
            {brand(false)}
            {company}
            {renderNav(false)}
            <div className="border-t border-white/10 shrink-0 py-1">{foot(false)}</div>
          </aside>
        </div>
      )}

      <div className="jz-adm-page flex-1 min-w-0 flex flex-col min-h-[calc(100vh-4rem)]">
        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
          <div className="max-w-[1500px] mx-auto">
          {actingAsAdmin && (
            <div className="bg-[#ffed00] text-black px-4 py-2.5 mb-5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
              <span className="flex items-center gap-2">
                <Eye className="w-4 h-4 shrink-0" /> You’re in {org.companyName}’s portal as an admin. Changes you make are saved to their account.
              </span>
              <button
                type="button"
                onClick={() => {
                  stopActing();
                  window.location.href = `/admin/organizers/view/${encodeURIComponent(org.id || "")}`;
                }}
                className="bg-black text-[#ffed00] px-3 py-1.5 cursor-pointer hover:bg-neutral-800"
              >
                Back to admin
              </button>
            </div>
          )}
            {children}
          </div>
        </main>
      </div>
      </div>

      {/* ── Toasts ────────────────────────────────────────────────── */}
      <div className={`fixed ${focus ? "bottom-20" : "bottom-4"} right-4 z-[90] flex flex-col gap-2 w-[calc(100%-2rem)] max-w-sm`} aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`flex items-start gap-3 px-4 py-3 text-sm font-bold jz-admin-fade ${
              t.kind === "error" ? "bg-white text-[#7a2f2f] border border-[#be6464]" : "bg-black text-white"
            }`}
          >
            {t.kind === "error" ? (
              <CircleX className="w-4 h-4 shrink-0 mt-0.5 text-[#be6464]" />
            ) : (
              <CircleCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#ffed00]" />
            )}
            <span className="flex-1 leading-snug">{t.msg}</span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="opacity-60 hover:opacity-100 cursor-pointer shrink-0"
              aria-label="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Close a dropdown when clicking anywhere outside it. */
function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);
  return ref;
}

function AccountMenu({ person, publicPage, onLogout, onSettings }: { person: { name: string; email: string; photo: string }; publicPage: string; onLogout: () => void; onSettings: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose(open, () => setOpen(false));
  const row = "w-full flex items-center gap-2.5 px-4 py-2.5 text-sm font-bold hover:bg-[#f7f7f7] cursor-pointer";
  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 h-9 pl-1 pr-2 text-white hover:bg-white/10 cursor-pointer" aria-expanded={open} aria-label="Account menu">
        <Avatar src={person.photo} name={person.name} size={28} />
        <span className="hidden md:block text-xs font-bold max-w-[120px] truncate">{person.name}</span>
        <ChevronDown className="w-3.5 h-3.5 text-white/70 hidden md:block" />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 w-64 bg-white text-black border border-black z-50 jz-admin-fade">
          <div className="px-4 py-3 border-b border-[#efefef] flex items-center gap-3">
            <Avatar src={person.photo} name={person.name} size={36} />
            <div className="min-w-0">
              <span className="block text-sm font-bold truncate">{person.name}</span>
              <span className="block text-xs text-[#6b6b6b] truncate">{person.email}</span>
            </div>
          </div>
          <button type="button" onClick={() => { setOpen(false); onSettings(); }} className={row}><Settings className="w-4 h-4" /> Account settings</button>
          <a href={publicPage} target="_blank" rel="noopener noreferrer" className={row}><ExternalLink className="w-4 h-4" /> Your public page</a>
          <button type="button" onClick={onLogout} className={`${row} border-t border-[#efefef]`}><LogOut className="w-4 h-4" /> Sign out</button>
        </div>
      )}
    </div>
  );
}
