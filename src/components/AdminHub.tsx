import React, { useEffect } from "react";
import { Loader2, Lock } from "lucide-react";
import TicketPrintSheet from "./TicketPrintSheet";
import { AdminProvider, useAdmin } from "./admin/AdminContext";
import AdminLayout from "./admin/AdminLayout";
import BookingDrawer from "./admin/BookingDrawer";
import DashboardPage from "./admin/pages/DashboardPage";
import { TicketsPage, CheckInPage } from "./admin/pages/TicketsPage";
import { EventSalesPage } from "./admin/pages/EventSalesPage";
import IssueTicketPage from "./admin/pages/IssueTicketPage";
import { OrdersPage, PaymentsPage } from "./admin/pages/SalesPages";
import { ClientsPage, UsersPage } from "./admin/pages/PeoplePages";
import EventsPage from "./admin/pages/EventsPage";
import ArtistsPage from "./admin/pages/ArtistsPage";
import OrganizersPage from "./admin/pages/OrganizersPage";
import MediaLibraryPage from "./admin/pages/MediaLibraryPage";
import AccountSettingsPage from "./admin/pages/AccountSettingsPage";
import DoorStaffPage from "./admin/pages/DoorStaffPage";
import ActivityPage from "./admin/pages/ActivityPage";
import RequestsPage from "./admin/pages/RequestsPage";

/**
 * The admin portal (/admin/*): a WordPress-style dashboard with a collapsible
 * side menu. Each section lives in ./admin/pages; shared data, routing and
 * lookups (customer names, event titles…) come from ./admin/AdminContext.
 */
export default function AdminHub({ onLogout }: { onLogout: () => void }) {
  return (
    <AdminProvider onLogout={onLogout}>
      <AdminShell />
    </AdminProvider>
  );
}

// Where a limited admin lands instead of the (full-admin-only) Dashboard.
const FIRST_SECTIONS: { section: string; to: string }[] = [
  { section: "events", to: "/admin/events" },
  { section: "artists", to: "/admin/artists" },
  { section: "tickets", to: "/admin/tickets" },
  { section: "door-staff", to: "/admin/door-staff" },
  { section: "media", to: "/admin/media" },
  { section: "settings", to: "/admin/settings" },
];

function AdminShell() {
  const { route, loading, printData, access, canOpen, navigate } = useAdmin();
  const allowed = canOpen(route.section);

  useEffect(() => {
    if (!access || allowed || route.section !== "dashboard") return;
    const first = FIRST_SECTIONS.find((s) => canOpen(s.section));
    if (first) navigate(first.to);
  }, [access, allowed, route.section, canOpen, navigate]);

  let page: React.ReactNode;
  switch (allowed ? route.section : "no-access") {
    case "no-access":
      page = (
        <div className="py-32 text-center max-w-sm mx-auto">
          <Lock className="w-8 h-8 text-black mx-auto mb-4" />
          <h1 className="font-display font-bold text-xl">You don't have access to this page</h1>
          <p className="text-sm text-[#666] mt-2">Your account can only manage some areas of the portal. Ask a full admin if you need more access.</p>
        </div>
      );
      break;
    case "tickets":
      page =
        route.sub === "new" ? (
          <React.Fragment key={route.query.toString()}>
            <IssueTicketPage />
          </React.Fragment>
        ) : route.sub === "check-in" ? (
          <CheckInPage />
        ) : route.sub === "by-event" ? (
          <EventSalesPage />
        ) : (
          <React.Fragment key={`${route.sub}-${route.query.get("event") || ""}-${route.query.get("package") || ""}`}>
            <TicketsPage view={route.sub === "upcoming" ? "upcoming" : "all"} />
          </React.Fragment>
        );
      break;
    case "orders":
      page = <OrdersPage />;
      break;
    case "payments":
      page = <PaymentsPage />;
      break;
    case "clients":
      page = <ClientsPage />;
      break;
    case "events":
      page = <EventsPage />;
      break;
    case "artists":
      page = <ArtistsPage />;
      break;
    case "organizers":
      page = <OrganizersPage />;
      break;
    case "media":
      page = <MediaLibraryPage />;
      break;
    case "users":
      page = <UsersPage />;
      break;
    case "door-staff":
      page = <DoorStaffPage />;
      break;
    case "activity":
      page = <ActivityPage />;
      break;
    case "requests":
      page = <RequestsPage />;
      break;
    case "settings":
      page = <AccountSettingsPage />;
      break;
    default:
      page = <DashboardPage />;
  }

  return (
    <AdminLayout>
      {loading || !access ? (
        <div className="py-32 text-center">
          <Loader2 className="w-8 h-8 text-black animate-spin mx-auto mb-3" />
          <p className="text-xs text-[#8a8a8a] tracking-widest font-bold">Loading dashboard data…</p>
        </div>
      ) : (
        <div key={`${route.section}/${route.sub}`} className="jz-page">
          {page}
        </div>
      )}
      <BookingDrawer />
      {printData && <TicketPrintSheet ticket={printData} />}
    </AdminLayout>
  );
}
