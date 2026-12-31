/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useState, useMemo, useEffect } from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useNavigate,
  useParams,
  useLocation,
  useSearchParams,
} from 'react-router-dom';
import { Info } from 'lucide-react';
import { countVisit, rememberRef } from './tracking';
import { onAuthStateChanged, signOut, auth, accountEmail } from './firebase';
import Navbar from './components/Navbar';
import HeroSection from './components/HeroSection';
import CategoryCircles from './components/CategoryCircles';
import EventCard from './components/EventCard';
import EventsForYou from './components/EventsForYou';
import UpcomingRows from './components/UpcomingRows';
import FaqAccordion from './components/FaqAccordion';
import Footer from './components/Footer';
import type { ArtistItem } from './components/ArtistsPage';
import ErrorBoundary from './components/ErrorBoundary';
import CookieBanner from './components/CookieBanner';
import { pageView, trackStep } from './analytics';
import { setPageHead, setStructuredData } from './pageHead';
import { eventJsonLd, jsonLdText } from '../api/_lib/eventSchema';
import type { OrderLineInput } from './orderLines';
import { releaseOwnHold } from './services/seatingService';
import { EventGridSkeleton, DetailPageSkeleton } from './components/Skeletons';
import HowItWorks from './components/HowItWorks';
import { Reveal, TicketDoodles } from './components/Decor';
import { categories, faqs } from './data';
import { SEED_LIVE_EVENTS, fixedPrice } from './seedLiveEvents';
import { eventIdForSlug } from '../api/_lib/codeEvents';
import { sameOrganizerName } from './organizerLookup';
import { EventItem, TicketOption, TicketTier, eventPath, getAvailableTiers, isListed, isPastEvent, eventFromPrice, salesClosed, withEventSlugs } from './types';
import { getEventPreview, getPublishedEvents, getAllArtists, syncAccountProfile } from './services/backendService';
import { getWordPressEvents } from './services/wordpressEventsService';

// Each page is its own download, so the first one opens quickly. The ones
// most people go to next are fetched in the background (see AppShell).
const pages = {
  CheckoutPage: () => import('./components/CheckoutPage'),
  CheckoutSuccessPage: () => import('./components/CheckoutSuccessPage'),
  EventDetailPage: () => import('./components/EventDetailPage'),
  EventsExplorerPage: () => import('./components/EventsExplorerPage'),
  ArtistDetailPage: () => import('./components/ArtistDetailPage'),
  LoginPage: () => import('./components/LoginPage'),
  SignupPage: () => import('./components/SignupPage'),
  UserDashboardPage: () => import('./components/UserDashboardPage'),
  HelpPage: () => import('./components/HelpPage'),
  RefundPoliciesPage: () => import('./components/RefundPoliciesPage'),
  TermsOfUsePage: () => import('./components/TermsOfUsePage'),
  AboutPage: () => import('./components/AboutPage'),
  ContactPage: () => import('./components/ContactPage'),
  AffiliatePage: () => import('./components/AffiliatePage'),
  TicketSafetyPage: () => import('./components/TicketSafetyPage'),
  PrivacyPolicyPage: () => import('./components/PrivacyPolicyPage'),
  OrganizersPage: () => import('./components/OrganizersPage'),
  OrganizerDetailPage: () => import('./components/OrganizerDetailPage'),
  ForOrganizersPage: () => import('./components/ForOrganizersPage'),
  ArtistsPage: () => import('./components/ArtistsPage'),
  TicketPage: () => import('./components/TicketPage'),
};
const CheckoutPage = lazy(pages.CheckoutPage);
const CheckoutSuccessPage = lazy(pages.CheckoutSuccessPage);
const EventDetailPage = lazy(pages.EventDetailPage);
const EventsExplorerPage = lazy(pages.EventsExplorerPage);
const ArtistDetailPage = lazy(pages.ArtistDetailPage);
const LoginPage = lazy(pages.LoginPage);
const SignupPage = lazy(pages.SignupPage);
const UserDashboardPage = lazy(pages.UserDashboardPage);
const HelpPage = lazy(pages.HelpPage);
const RefundPoliciesPage = lazy(pages.RefundPoliciesPage);
const TermsOfUsePage = lazy(pages.TermsOfUsePage);
const AboutPage = lazy(pages.AboutPage);
const ContactPage = lazy(pages.ContactPage);
const AffiliatePage = lazy(pages.AffiliatePage);
const TicketSafetyPage = lazy(pages.TicketSafetyPage);
const PrivacyPolicyPage = lazy(pages.PrivacyPolicyPage);
const OrganizersPage = lazy(pages.OrganizersPage);
const OrganizerDetailPage = lazy(pages.OrganizerDetailPage);
const ForOrganizersPage = lazy(pages.ForOrganizersPage);
const ArtistsPage = lazy(pages.ArtistsPage);
const TicketPage = lazy(pages.TicketPage);

type AuthUser = { email: string; name: string; profileImage?: string } | null;

// ---------------------------------------------------------------------------
// Small shared building blocks
// ---------------------------------------------------------------------------

/** Scroll to the top of the document whenever the route changes. */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname]);
  return null;
}

/** Keep the browser-tab title in sync with the current route (SEO + UX). */
const PAGE_TITLES: Array<{ match: (path: string) => boolean; title: string }> = [
  { match: (p) => p === '/', title: 'Jazba Tickets — Book Live Events, Concerts & Artists' },
  { match: (p) => p === '/events', title: 'All Events — Jazba Tickets' },
  { match: (p) => p.startsWith('/events/'), title: 'Event Details — Jazba Tickets' },
  { match: (p) => p === '/artists', title: 'Book an Artist — Jazba Tickets' },
  { match: (p) => p.startsWith('/artists/'), title: 'Artist Profile — Jazba Tickets' },
  { match: (p) => p === '/checkout', title: 'Secure Checkout — Jazba Tickets' },
  { match: (p) => p === '/checkout/success', title: 'Order Confirmed — Jazba Tickets' },
  { match: (p) => p === '/dashboard', title: 'My Account — Jazba Tickets' },
  { match: (p) => p === '/help', title: 'Help Centre — Jazba Tickets' },
  { match: (p) => p === '/about', title: 'About Us — Jazba Tickets' },
  { match: (p) => p === '/contact', title: 'Contact — Jazba Tickets' },
  { match: (p) => p === '/refund-policies', title: 'Refund Policy — Jazba Tickets' },
  { match: (p) => p === '/terms-of-use', title: 'Terms of Use — Jazba Tickets' },
  { match: (p) => p === '/affiliates', title: 'Affiliate Programme — Jazba Tickets' },
  { match: (p) => p === '/ticket-safety', title: 'Ticket Safety — Jazba Tickets' },
  { match: (p) => p === '/privacy', title: 'Privacy Policy — Jazba Tickets' },
  { match: (p) => p === '/organizers', title: 'Event Organisers — Jazba Tickets' },
  { match: (p) => p === '/for-organizers', title: 'Sell Tickets to Your Events — Jazba Tickets' },
  { match: (p) => p.startsWith('/organizers/'), title: 'Organiser Profile — Jazba Tickets' },
  { match: (p) => p.startsWith('/ticket/'), title: 'Your Ticket — Jazba Tickets' },
  { match: (p) => p === '/login', title: 'Sign In — Jazba Tickets' },
  { match: (p) => p === '/signup', title: 'Sign Up — Jazba Tickets' },
];

/** What search engines show under the title. */
const DESCRIPTIONS: Record<string, string> = {
  '/events': 'Every upcoming concert, qawwali, mushaira, theatre and comedy night on Jazba Tickets, in the UK, Pakistan and beyond. Search by city, date or artist and book securely.',
  '/artists': 'Book singers, bands, comedians and hosts for your own event at one flat fee. Send an enquiry to the artist through Jazba Tickets.',
  '/organizers': 'The organisers behind the shows on Jazba Tickets. Follow them to hear about new events first.',
  '/for-organizers': 'Sell tickets to your event with Jazba Tickets: your own event page, seat maps, promo codes, door scanning and sales reports.',
  '/help': 'Help with tickets, refunds, payments and your account on Jazba Tickets.',
  '/about': 'Who runs Jazba Tickets, and how we bring live music, poetry and theatre to audiences in the UK and Pakistan.',
  '/contact': 'Get in touch with the Jazba Tickets team about an order, an event or a booking.',
  '/refund-policies': 'When you can cancel a ticket, what you get back and how long it takes.',
  '/ticket-safety': 'How to spot a genuine Jazba ticket, send one to a friend safely and avoid scams.',
};
/** Personal pages stay out of search engines. */
const PRIVATE_PAGES = /^\/(checkout|dashboard|login|signup|ticket)(\/|$)/;

function PageTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    const entry = PAGE_TITLES.find((t) => t.match(pathname));
    setPageHead({
      title: entry ? entry.title : 'Page Not Found — Jazba Tickets',
      description: DESCRIPTIONS[pathname],
      path: pathname,
      hidden: !entry || PRIVATE_PAGES.test(pathname),
    });
    // A moment later, so an event's own title is in place.
    const t = setTimeout(() => void pageView(), 1200);
    return () => clearTimeout(t);
  }, [pathname]);
  return null;
}

function PageLoading() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center bg-white">
      <div className="flex items-center gap-3 text-black">
        <span className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
        <span className="text-sm font-bold tracking-wide">Loading…</span>
      </div>
    </div>
  );
}

function NotFoundView() {
  const navigate = useNavigate();
  return (
    <div className="jz-page min-h-[70vh] bg-white flex items-center justify-center px-6 text-center">
      <div className="max-w-md">
        <div className="font-display font-bold text-6xl sm:text-7xl leading-none text-black">404</div>
        <h1 className="font-display font-bold text-2xl mt-4">This page took an early exit.</h1>
        <p className="text-sm text-[#666] mt-3 leading-relaxed">
          The link may be broken or the show has ended. Let's get you back to the good stuff.
        </p>
        <div className="flex flex-wrap gap-3 justify-center mt-8">
          <button
            onClick={() => navigate('/')}
            className="bg-[#ffed00] text-black font-bold text-sm px-6 py-3.5 cursor-pointer"
          >
            Back to home
          </button>
          <button
            onClick={() => navigate('/events')}
            className="bg-black text-white font-bold text-sm px-6 py-3.5 cursor-pointer hover:bg-neutral-800 transition-colors"
          >
            Browse events
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Route views — each turns URL / router state into the props the pages expect
// ---------------------------------------------------------------------------

function HomeView({ events, eventsLoaded }: { events: EventItem[]; eventsLoaded: boolean }) {
  const navigate = useNavigate();

  // Home sections only ever show events that haven't happened yet — past
  // events live in the "Past events" view on the explorer page.
  const liveEvents = useMemo(() => events.filter((e) => !isPastEvent(e)), [events]);
  const topEvents = useMemo(() => liveEvents.filter((e) => e.type === 'top'), [liveEvents]);
  const nearByEvents = useMemo(() => liveEvents.filter((e) => e.type === 'near-by'), [liveEvents]);
  // Shows on per category; empty categories aren't offered on the home page.
  const categoryCounts = useMemo(() => {
    const m: Record<string, number> = { all: liveEvents.length };
    for (const e of liveEvents) m[e.category] = (m[e.category] || 0) + 1;
    return m;
  }, [liveEvents]);

  const goDetail = (evt: EventItem) => navigate(eventPath(evt));
  const goCheckout = (evt: EventItem) =>
    navigate('/checkout', { state: { event: evt, quantity: 1, tier: 'general' } });

  return (
    <>
      <HeroSection
        events={liveEvents}
        loading={!eventsLoaded}
        onSearchSubmit={({ query, city }) => {
          const p = new URLSearchParams();
          if (query) p.set('q', query);
          if (city) p.set('city', city);
          const qs = p.toString();
          navigate(qs ? `/events?${qs}` : '/events');
        }}
      />

      <CategoryCircles
        categories={categories}
        selectedCategory="all"
        counts={categoryCounts}
        onSelectCategory={(id) => navigate(id === 'all' ? '/events' : `/events?category=${id}`)}
      />

      <HowItWorks />

      {/* TOP EVENTS */}
      <section className="relative" id="top-events">
      <TicketDoodles />
      <div className="max-w-7xl mx-auto px-4 py-9 sm:px-6 md:px-8 jz-above">
        <Reveal className="flex items-end justify-between mb-5">
          <div>
            <span className="text-[10px] font-bold tracking-[0.18em] uppercase text-[#666]">Featured</span>
            <h2 className="text-3xl md:text-4xl font-display font-bold text-black tracking-tight leading-[0.95] mt-2">Top events</h2>
          </div>
          <button
            onClick={() => navigate('/events')}
            className="text-sm font-bold text-black underline cursor-pointer shrink-0"
          >
            View all
          </button>
        </Reveal>

        {!eventsLoaded ? (
          <EventGridSkeleton />
        ) : topEvents.length === 0 ? (
          <div className="p-12 text-center bg-neutral-50 rounded-3xl max-w-lg mx-auto">
            <Info className="w-10 h-10 text-neutral-400 mx-auto mb-3" />
            <h4 className="font-extrabold text-[#E34718] text-lg">Nothing featured just now</h4>
            <p className="text-xs text-neutral-500 font-bold mt-1">See every upcoming show on the events page.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-5 gap-y-7">
            {topEvents.map((evt, i) => (
              <React.Fragment key={evt.id}>
                <Reveal delay={Math.min(i, 3) * 120}>
                  <EventCard event={evt} onBook={goCheckout} onViewDetail={goDetail} />
                </Reveal>
              </React.Fragment>
            ))}
          </div>
        )}
      </div>
      </section>

      {!eventsLoaded ? (
        <section className="max-w-7xl mx-auto px-4 py-9 sm:px-6 md:px-8">
          <EventGridSkeleton />
        </section>
      ) : (
        <EventsForYou events={liveEvents} onBook={goCheckout} onViewDetail={goDetail} />
      )}

      {/* NEAR BY — hidden while there are no local shows to list */}
      {(!eventsLoaded || nearByEvents.length > 0) && (
      <section className="max-w-7xl mx-auto px-4 py-9 sm:px-6 md:px-8" id="near-by">
        <div className="flex items-end justify-between mb-5">
          <div>
            <span className="text-[10px] font-bold tracking-[0.18em] uppercase text-[#666]">Close to home</span>
            <h2 className="text-3xl md:text-4xl font-display font-bold text-black tracking-tight leading-[0.95] mt-2">Events near you</h2>
          </div>
          <button
            onClick={() => navigate('/events')}
            className="text-sm font-bold text-black underline cursor-pointer shrink-0"
          >
            View all
          </button>
        </div>

        {!eventsLoaded ? (
          <EventGridSkeleton />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-5 gap-y-7">
            {nearByEvents.map((evt) => (
              <EventCard key={evt.id} event={evt} onBook={goCheckout} onViewDetail={goDetail} />
            ))}
          </div>
        )}
      </section>
      )}

      {eventsLoaded && (
        <UpcomingRows
          events={liveEvents}
          onBook={goCheckout}
          onViewAll={() => navigate('/events')}
          onViewDetail={goDetail}
        />
      )}

      <FaqAccordion faqs={faqs} />
    </>
  );
}

function ExplorerView({ events, eventsLoaded }: { events: EventItem[]; eventsLoaded: boolean }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const dateParam = params.get('date');

  if (!eventsLoaded) {
    return (
      <div className="jz-page bg-white min-h-screen">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 py-12">
          <div className="animate-pulse bg-neutral-200 h-9 w-56 mb-3" />
          <div className="animate-pulse bg-neutral-100 h-4 w-80 mb-10" />
          <EventGridSkeleton count={8} />
        </div>
      </div>
    );
  }

  return (
    <EventsExplorerPage
      events={events}
      categories={categories}
      initialCategory={params.get('category') || 'all'}
      initialSearchTerm={params.get('q') || ''}
      initialCity={params.get('city') || ''}
      initialVenue={params.get('venue') || ''}
      initialTicketClass={params.get('class') || ''}
      initialDateOffset={dateParam !== null ? Number(dateParam) : null}
      onBook={(evt) => navigate('/checkout', { state: { event: evt, quantity: 1, tier: 'general' } })}
      onViewDetail={(evt) => navigate(eventPath(evt))}
      onBackToHome={() => navigate('/')}
    />
  );
}

function EventDetailView({
  events,
  listedEvents,
  eventsLoaded,
  authChecked,
  signedIn,
}: {
  events: EventItem[];
  listedEvents: EventItem[];
  eventsLoaded: boolean;
  authChecked: boolean;
  signedIn: boolean;
}) {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  // Readable slug first; the raw id still resolves so older links
  // (e.g. /events/wp-700, Stripe's cancel link) keep working. Link-only
  // events open here too — they're only left out of the listings.
  const found = events.find((e) => e.slug === slug) || events.find((e) => e.id === slug || e.id === eventIdForSlug(slug));

  // Not on sale: a draft or an event in review, which its organiser and the
  // Jazba team can preview by its id (/events/<id>).
  const [preview, setPreview] = useState<{ id: string; event: EventItem | null } | null>(null);
  const previewReady = preview?.id === slug;
  useEffect(() => {
    if (!eventsLoaded || found || !authChecked || !signedIn || previewReady) return;
    let cancelled = false;
    getEventPreview(slug).then((event) => {
      if (!cancelled) setPreview({ id: slug, event });
    });
    return () => {
      cancelled = true;
    };
  }, [eventsLoaded, found, authChecked, signedIn, slug, previewReady]);
  const previewEvent = !found && previewReady ? preview?.event || null : null;
  const event = found || previewEvent;

  useEffect(() => {
    if (!event) return;
    const url = `https://jazbatickets.com${eventPath(event)}`;
    const facts = [event.fullDate || [event.date, event.year].filter(Boolean).join(' '), event.location].filter(Boolean).join(' · ');
    const hidden = !!previewEvent || !isListed(event);
    setPageHead({
      title: `${previewEvent ? 'Preview: ' : ''}${event.title} — Tickets | Jazba Tickets`,
      description: `${facts}. ${(event.description || '').replace(/\*\*/g, '').replace(/\s+/g, ' ')}`.trim().slice(0, 190),
      path: eventPath(event),
      // Link-only events and previews stay out of search engines.
      hidden,
    });
    const schema = hidden || isPastEvent(event) ? null : eventJsonLd(event, url);
    setStructuredData(schema ? jsonLdText(schema) : '');
    return () => setStructuredData('');
  }, [event, previewEvent]);

  // Where this visitor came from (?ref= / utm_source), for the order, and one
  // visit counted for the event's insights. Previews don't count.
  const liveId = found?.id || '';
  useEffect(() => {
    if (!liveId) return;
    const ref = rememberRef(liveId, location.search);
    // Events listed from WordPress aren't sold here, so aren't counted.
    if (!liveId.startsWith('wp-')) countVisit(liveId, ref);
    void trackStep('view_item', found!, eventFromPrice(found!));
    // Counted once per event opened, not again as the address settles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveId]);

  if (!eventsLoaded) return <DetailPageSkeleton />;
  if (!event) {
    // Signed in: wait for the preview check before saying "not found".
    if (!authChecked || (signedIn && !previewReady)) return <DetailPageSkeleton />;
    return <NotFoundView />;
  }
  if (!previewEvent && event.slug && event.slug !== slug) return <Navigate to={`${eventPath(event)}${location.search}`} replace />;

  return (
    <EventDetailPage
      event={event}
      allEvents={listedEvents}
      preview={!!previewEvent}
      onBack={() => navigate('/events')}
      onBook={(evt, quantity, tier, promo, seats, lines) => navigate('/checkout', { state: { event: evt, quantity, tier, promo, seats, lines } })}
      onSelectRelatedEvent={(evt) => navigate(eventPath(evt))}
      onRequireLogin={() => navigate('/login')}
    />
  );
}

function CheckoutView({
  events,
  eventsLoaded,
  authChecked,
}: {
  events: EventItem[];
  eventsLoaded: boolean;
  authChecked: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const state = location.state as { event?: EventItem; quantity?: number; tier?: TicketTier; promo?: string; seats?: string[]; lines?: OrderLineInput[] } | null;

  // Direct links from other sites carry no router state, only the URL:
  // /checkout?event=<slug or id>&qty=1&tier=general
  const eventParam = searchParams.get('event') || '';
  const linkedEvent = state?.event
    ? undefined
    : events.find((e) => e.slug === eventParam) || events.find((e) => e.id === eventParam);
  const event = state?.event || linkedEvent;
  const qtyParam = Number(searchParams.get('qty'));
  const quantity = state?.quantity || (Number.isInteger(qtyParam) && qtyParam >= 1 && qtyParam <= 10 ? qtyParam : 1);
  const tier = state?.tier || searchParams.get('tier') || 'general';

  if (!event) {
    if (!eventParam) return <Navigate to="/events" replace />;
    if (!eventsLoaded) return <PageLoading />;
    return <Navigate to={`/events/${encodeURIComponent(eventParam)}`} replace />;
  }

  // Past events, partner-sold events, events with no tickets on sale yet and
  // events whose sales have closed can't be booked here — the event page
  // explains where to get tickets.
  if (isPastEvent(event) || getAvailableTiers(event).length === 0 || salesClosed(event)) {
    return <Navigate to={eventPath(event)} replace />;
  }

  // Seats are chosen on the event page first (an empty list: the package
  // has no numbered places).
  if (event.seating && !Array.isArray(state?.seats)) return <Navigate to={eventPath(event)} replace />;

  // An account is optional. Wait to know whether there is one, so the form
  // starts with their details.
  if (!authChecked) return <PageLoading />;

  return (
    <CheckoutPage
      event={event}
      initialQuantity={quantity}
      initialTier={tier}
      initialLines={state?.lines}
      initialPromo={state?.promo}
      seats={state?.seats}
      onChangeSeats={() => navigate(eventPath(event), { replace: true })}
      onSignIn={async (lines, promo) => {
        // Seats kept for a guest have to be free before the account can take them.
        if (event.seating) await releaseOwnHold(event.id);
        navigate('/login', { state: { redirectTo: `/checkout${location.search}`, checkoutState: { event, quantity: lines[0]?.quantity || 1, tier: lines[0]?.tier || tier, promo, seats: state?.seats, lines } } });
      }}
      onBack={() => navigate(-1)}
    />
  );
}

/** Where Stripe's hosted Checkout page redirects back to after payment. */
function CheckoutSuccessView({ events, eventsLoaded }: { events: EventItem[]; eventsLoaded: boolean }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Once confirmed, the payment session leaves the address (it opens the
  // order), but a refresh of this tab still finds it.
  const sessionId = searchParams.get('session_id') || sessionStorage.getItem('jazba-paid') || '';

  if (!eventsLoaded) return <PageLoading />;

  return (
    <CheckoutSuccessPage
      sessionId={sessionId}
      events={events}
      onPaid={() => {
        try {
          sessionStorage.setItem('jazba-paid', sessionId);
          window.history.replaceState(window.history.state, '', '/checkout/success');
        } catch { /* it stays in the address */ }
      }}
      onGoToDashboard={() => navigate('/dashboard?tab=passes')}
      onBrowseEvents={() => navigate('/events')}
    />
  );
}

function ArtistsView({ events }: { events: EventItem[] }) {
  const navigate = useNavigate();
  return (
    <ArtistsPage
      onBackToHome={() => navigate('/')}
      onViewShowDetail={(showTitle) => {
        const matched = events.find((e) => e.title.toLowerCase().includes(showTitle.toLowerCase()));
        navigate(matched ? eventPath(matched) : `/events?q=${encodeURIComponent(showTitle)}`);
      }}
      onSelectArtist={(artist) => navigate(`/artists/${artist.id}`, { state: { artist } })}
      onRequireLogin={() => navigate('/login')}
    />
  );
}

function ArtistDetailView({ events }: { events: EventItem[] }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const passed = (location.state as { artist?: ArtistItem } | null)?.artist;

  const [artist, setArtist] = useState<ArtistItem | null>(passed ?? null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (passed && passed.id === id) {
      setArtist(passed);
      return;
    }
    let cancelled = false;
    Promise.all([getAllArtists(), import('./components/ArtistsPage')]).then(([profiles, { mapArtistProfileToItem }]) => {
      if (cancelled) return;
      const found = profiles.map(mapArtistProfileToItem).find((a) => a.id === id) || null;
      setArtist(found);
      setNotFound(!found);
    });
    return () => {
      cancelled = true;
    };
  }, [id, passed]);

  useEffect(() => {
    if (artist) setPageHead({ title: `${artist.name} — Book This Artist | Jazba Tickets`, description: `Book ${artist.name} for your event through Jazba Tickets.`, path: `/artists/${id}` });
  }, [artist]);

  if (notFound) return <NotFoundView />;
  if (!artist) return <DetailPageSkeleton />;

  return (
    <ArtistDetailPage
      artist={artist}
      allEvents={events}
      onBack={() => navigate('/artists')}
      onViewShowDetail={(evt) => navigate(eventPath(evt))}
      onBookEvent={(evt) => navigate('/checkout', { state: { event: evt, quantity: 1, tier: 'general' } })}
      onRequireLogin={() => navigate('/login')}
    />
  );
}

function DashboardView({
  events,
  currentUser,
  onLogout,
}: {
  events: EventItem[];
  currentUser: AuthUser;
  onLogout: () => void;
}) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  return (
    <UserDashboardPage
      currentUser={currentUser}
      allEvents={events}
      onLogout={onLogout}
      onBackToHome={() => navigate('/')}
      onViewShowDetail={(evt) => navigate(eventPath(evt))}
      onExploreEvents={() => navigate('/events')}
      initialTab={searchParams.get('tab') || undefined}
    />
  );
}

// Login/signup can carry a post-auth destination (e.g. an interrupted
// checkout) in router state, so the visitor lands back where they left off.
type AuthRedirectState = { redirectTo?: string; checkoutState?: unknown } | null;

function LoginView() {
  const navigate = useNavigate();
  const location = useLocation();
  const redirect = location.state as AuthRedirectState;

  const handleSuccess = () => {
    if (redirect?.redirectTo) {
      navigate(redirect.redirectTo, { state: redirect.checkoutState, replace: true });
    } else {
      navigate('/');
    }
  };

  return (
    <LoginPage
      initialMode="login"
      onBack={() => navigate('/')}
      onSuccess={handleSuccess}
      onSwitchToSignup={() => navigate('/signup', { state: redirect })}
    />
  );
}

function SignupView() {
  const navigate = useNavigate();
  const location = useLocation();
  const redirect = location.state as AuthRedirectState;

  const handleSuccess = () => {
    if (redirect?.redirectTo) {
      navigate(redirect.redirectTo, { state: redirect.checkoutState, replace: true });
    } else {
      navigate('/');
    }
  };

  return (
    <SignupPage
      onBack={() => navigate('/')}
      onSuccess={handleSuccess}
      onSwitchToLogin={() => navigate('/login', { state: redirect })}
    />
  );
}

// ---------------------------------------------------------------------------
// Shell — holds global state (events + auth) and the chrome (nav + footer)
// ---------------------------------------------------------------------------

function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();

  const [events, setEvents] = useState<EventItem[]>([]);
  const [eventsLoaded, setEventsLoaded] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser>(null);
  // False until Firebase resolves the stored session — pages that gate on
  // login wait for this instead of treating "still checking" as "signed out".
  const [authChecked, setAuthChecked] = useState(false);

  // Load published events once — the site's own (Firestore) plus every event
  // published on jazbaentertainment.com. Either source failing leaves the
  // other one showing.
  useEffect(() => {
    Promise.allSettled([getWordPressEvents(), getPublishedEvents()])
      .then((results) => {
        const live = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
        // An event defined in code that also has a saved copy (edited in the
        // admin, or by its organiser) shows the saved values — the same ones
        // checkout charges — with the code filling in anything left empty.
        // Where and when stay as written in code: the admin form fills in
        // defaults (e.g. "London", "19:30") for those when it saves.
        const CODE_OWNED = new Set(['id', 'slug', 'location', 'time', 'date', 'fullDate', 'year', 'endsOn', 'type', 'category', 'venue', 'city', 'country', 'startTime', 'endTime']);
        const liveById = new Map(live.map((e) => [e.id, e]));
        const filled = (v: unknown) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);
        const seeds = SEED_LIVE_EVENTS.map((seed) => {
          const saved = liveById.get(seed.id);
          if (!saved) return seed;
          const merged: Record<string, unknown> = { ...seed };
          // Once the date, time or venue were changed in the organiser portal,
          // the saved where / when win too.
          const portalWhereWhen = !!(saved as unknown as Record<string, unknown>).whereWhenEditedAt;
          for (const [k, v] of Object.entries(saved)) {
            const codeOwned = CODE_OWNED.has(k) && !(portalWhereWhen && !['id', 'slug', 'type', 'category'].includes(k));
            if (!codeOwned && filled(v)) merged[k] = v;
          }
          // An impossibly low saved price (a USD price saved as rupees) shows
          // the price in code instead, the one checkout charges.
          if (Array.isArray(merged.ticketOptions)) {
            merged.ticketOptions = (merged.ticketOptions as TicketOption[]).map((o) => ({ ...o, price: fixedPrice(seed.id, Number(o.price), o.id) }));
          }
          merged.price = fixedPrice(seed.id, Number(merged.price));
          const savedTierPrices = merged.tierPrices as EventItem['tierPrices'];
          if (savedTierPrices?.general !== undefined) {
            merged.tierPrices = { ...savedTierPrices, general: fixedPrice(seed.id, Number(savedTierPrices.general)) };
          }
          // The loader's stock photo is a placeholder, not a real banner.
          if (String(saved.image || '').includes('images.unsplash.com')) merged.image = seed.image;
          // A saved presenter left without a logo or bio keeps the one in code.
          if (Array.isArray(saved.coPresenters) && Array.isArray(seed.coPresenters)) {
            merged.coPresenters = (saved.coPresenters as NonNullable<EventItem['coPresenters']>).map((p) => {
              const code = seed.coPresenters!.find((c) => sameOrganizerName(c.name, p?.name));
              return code ? { ...p, bio: p.bio || code.bio, imageUrl: p.imageUrl || code.imageUrl } : p;
            });
          }
          return merged as unknown as EventItem;
        });
        const seedIds = new Set(SEED_LIVE_EVENTS.map((e) => e.id));
        const combined = [...seeds, ...live.filter((e) => !seedIds.has(e.id))];
        const unique = combined.filter((event, index, all) =>
          all.findIndex((candidate) =>
            candidate.id === event.id
            || candidate.title.trim().toLowerCase() === event.title.trim().toLowerCase()
          ) === index,
        );
        setEvents(withEventSlugs(unique));
      })
      .finally(() => setEventsLoaded(true));
  }, []);

  useEffect(() => {
    // Fetch the pages people open next while nothing else is happening.
    const later = (window as any).requestIdleCallback || ((f: () => void) => setTimeout(f, 2500));
    const t = setTimeout(() => later(() => {
      if ((navigator as any).connection?.saveData) return;
      for (const p of [pages.EventDetailPage, pages.EventsExplorerPage, pages.CheckoutPage]) p().catch(() => undefined);
    }), 2500);
    return () => clearTimeout(t);
  }, []);

  // Track Firebase auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (user) {
        setCurrentUser({
          email: accountEmail(user),
          name: user.displayName || accountEmail(user).split('@')[0] || 'Concert Fan',
          profileImage: user.photoURL || '',
        });
        // Repairs profiles saved without an email (older Google/Facebook sign-ins).
        syncAccountProfile(user);
      } else {
        setCurrentUser(null);
      }
      setAuthChecked(true);
    });
    return () => unsubscribe();
  }, []);

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setCurrentUser(null);
      navigate('/');
    } catch (err) {
      console.error('Logout error:', err);
    }
  };

  // Navbar / Footer section links → routes (or anchor-scroll on home)
  const handleSection = (id: string) => {
    if (id === 'explorer') return navigate('/events');
    if (id === 'artists') return navigate('/artists');
    if (id === 'help') return navigate('/help');
    if (id === 'about') return navigate('/about');
    if (id === 'contact') return navigate('/contact');
    if (id === 'affiliates') return navigate('/affiliates');
    if (id === 'ticket-safety') return navigate('/ticket-safety');
    if (id === 'privacy') return navigate('/privacy');
    if (id === 'organizers') return navigate('/organizers');
    if (id === 'for-organizers') return navigate('/for-organizers');
    if (id === 'top') {
      if (location.pathname !== '/') navigate('/');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const scrollToEl = () => {
      const el = document.getElementById(id);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      else window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    if (location.pathname !== '/') {
      navigate('/');
      setTimeout(scrollToEl, 150);
    } else {
      scrollToEl();
    }
  };

  const isHome = location.pathname === '/';
  // Link-only events are on sale to anyone with the link, but never listed.
  const listedEvents = useMemo(() => events.filter(isListed), [events]);

  return (
    <div className="min-h-screen bg-background font-sans text-on-background overflow-x-clip" id="jazbaticket-root">
      <Navbar
        onScrollToSection={handleSection}
        onOpenAuth={(type) => navigate(`/${type}`)}
        currentUser={currentUser}
        onGoToDashboard={(tab?: string) => navigate(tab ? `/dashboard?tab=${tab}` : '/dashboard')}
        onLogout={handleLogout}
        isHome={isHome}
      />

      <ErrorBoundary resetKey={location.pathname}>
      <Suspense fallback={/^\/(events|artists|organizers)\/./.test(location.pathname) ? <DetailPageSkeleton /> : <PageLoading />}>
      <Routes>
        <Route path="/" element={<HomeView events={listedEvents} eventsLoaded={eventsLoaded} />} />
        <Route path="/events" element={<ExplorerView events={listedEvents} eventsLoaded={eventsLoaded} />} />
        <Route
          path="/events/:slug"
          element={
            <EventDetailView
              events={events}
              listedEvents={listedEvents}
              eventsLoaded={eventsLoaded}
              authChecked={authChecked}
              signedIn={!!currentUser}
            />
          }
        />
        <Route path="/tyotkarachi" element={<Navigate to="/events/tyotkarachi" replace />} />
        <Route path="/barakha-birmingham" element={<Navigate to={`/events/barakha-birmingham${location.search}`} replace />} />
        {/* Shaam-e-Jazba was one event for all three cities, now one per city:
            its old links list the three. */}
        <Route path="/events/shaam-e-jazba-mehak-ali" element={<Navigate to="/events?q=Mehak%20Ali" replace />} />
        <Route path="/events/shaam-e-jazba-mehak-ali-live-2027" element={<Navigate to="/events?q=Mehak%20Ali" replace />} />
        <Route
          path="/checkout"
          element={<CheckoutView events={events} eventsLoaded={eventsLoaded} authChecked={authChecked} />}
        />
        <Route path="/ticket/:id" element={<TicketPage events={events} signedIn={!!currentUser} authChecked={authChecked} />} />
        <Route path="/checkout/success" element={<CheckoutSuccessView events={events} eventsLoaded={eventsLoaded} />} />
        <Route path="/artists" element={<ArtistsView events={listedEvents} />} />
        <Route path="/artists/:id" element={<ArtistDetailView events={listedEvents} />} />
        <Route path="/organizers" element={<OrganizersPage />} />
        <Route path="/for-organizers" element={<ForOrganizersPage />} />
        <Route path="/organizers/:id" element={<OrganizerDetailPage allEvents={listedEvents} onRequireLogin={() => navigate('/login')} />} />
        <Route path="/dashboard" element={<DashboardView events={events} currentUser={currentUser} onLogout={handleLogout} />} />
        <Route path="/help" element={<HelpPage onBackToHome={() => navigate('/')} onExploreEvents={() => navigate('/events')} />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/refund-policies" element={<RefundPoliciesPage onBackToHome={() => navigate('/')} />} />
        <Route path="/terms-of-use" element={<TermsOfUsePage onBackToHome={() => navigate('/')} />} />
        <Route path="/affiliates" element={<AffiliatePage />} />
        <Route path="/ticket-safety" element={<TicketSafetyPage />} />
        <Route path="/privacy" element={<PrivacyPolicyPage />} />
        <Route path="/login" element={<LoginView />} />
        <Route path="/signup" element={<SignupView />} />
        <Route path="*" element={<NotFoundView />} />
      </Routes>
      </Suspense>
      </ErrorBoundary>

      <Footer
        onScrollToSection={handleSection}
        onSubscribe={(email) => console.log(`Subscribed email: ${email}`)}
        onViewRefundPolicies={() => navigate('/refund-policies')}
        onViewTermsOfUse={() => navigate('/terms-of-use')}
      />
      <CookieBanner />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <PageTitle />
      <AppShell />
    </BrowserRouter>
  );
}
