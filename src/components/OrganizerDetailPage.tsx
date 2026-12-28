import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { shareOrCopy } from '../share';
import {
  ArrowLeft, Check, Share2, Globe, MapPin, Mail, PhoneCall, Building2, Loader2, ExternalLink,
} from 'lucide-react';
import { EventItem, eventPath, isPastEvent } from '../types';
import { eventSortTime } from '../eventDates';
import EventCard from './EventCard';
import { getOrganizerById, OrganizerProfile } from '../services/backendService';
import { useFollow } from '../useFollow';
import { findOrganizerBySlug, namedOnEvent, organizerSlug } from '../organizerLookup';
import { GlowField } from './Decor';

interface OrganizerDetailPageProps {
  allEvents: EventItem[];
  onRequireLogin: () => void;
}

const overline = 'text-[10px] font-bold tracking-[0.18em] uppercase';

/** Only plain web links: "instagram.com/x" → https://instagram.com/x; anything
 *  else (javascript:, data:…) is dropped. Organisers type these themselves. */
function webLink(value?: string): string {
  const v = (value || '').trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return '';
  return `https://${v}`;
}

const SOCIALS: { key: string; label: string }[] = [
  { key: 'instagram', label: 'Instagram' },
  { key: 'facebook', label: 'Facebook' },
  { key: 'tiktok', label: 'TikTok' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'x', label: 'X (Twitter)' },
];

export default function OrganizerDetailPage({ allEvents, onRequireLogin }: OrganizerDetailPageProps) {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();

  const [organizer, setOrganizer] = useState<OrganizerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const follow = useFollow('organizer', id || '', onRequireLogin);
  const isFollowing = follow.following;
  const followerCount = follow.count ?? 0;
  const followBusy = follow.busy;
  const handleToggleFollow = follow.toggle;
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    getOrganizerById(id)
      // Applications still in review (or paused organisers) aren't public.
      .then((org) => (org && (!org.status || org.status === 'approved') ? org : null))
      // /organizers/<name> (e.g. jazba-entertainment): that organiser's profile, if one exists.
      .then((org) => org || (/^[a-z0-9-]+$/.test(id) ? findOrganizerBySlug(id) : null))
      .then((org) => {
        if (cancelled) return;
        if (org && org.id && org.id !== id) navigate(`/organizers/${encodeURIComponent(org.id)}`, { replace: true });
        setOrganizer(org);
      })
      .catch(() => !cancelled && setOrganizer(null))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [id, navigate]);

  // A presenter named on events but without a profile yet (/organizers/<name>):
  // a simple page from those events — name, logo, bio and their shows.
  const nameOnly = useMemo<OrganizerProfile | null>(() => {
    if (organizer || !id || !/^[a-z0-9-]+$/.test(id)) return null;
    let found: { name: string; logo: string; bio: string } | null = null;
    for (const evt of allEvents) {
      for (const p of evt.coPresenters || []) {
        if (p?.name && organizerSlug(p.name) === id) {
          found = { name: found?.name || p.name, logo: found?.logo || p.imageUrl || '', bio: found?.bio || p.bio || '' };
        }
      }
      if (evt.organizerName && organizerSlug(evt.organizerName) === id) {
        found = { name: found?.name || evt.organizerName, logo: found?.logo || evt.organizerImage || '', bio: found?.bio || evt.organizerBio || '' };
      }
    }
    if (!found) return null;
    return {
      id, userId: '', companyName: found.name, contactName: '', email: '', phone: '', logoUrl: found.logo, bannerUrl: '',
      description: found.bio, website: '', location: '', specialties: [], socialLinks: {}, featured: false,
    } as unknown as OrganizerProfile;
  }, [organizer, id, allEvents]);
  const isNameOnly = !organizer && !!nameOnly;

  const handleShare = async () => {
    try {
      const result = await shareOrCopy({
        title: document.title,
        text: 'Event organiser on Jazba Tickets.',
      });
      if (result === 'copied') {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch (err) {
      console.error('Failed to share', err);
    }
  };

  // Events this organiser is behind. A self-registered organiser's events
  // carry their account id; for profiles an admin created (whose userId is
  // the admin's own) match the organiser name entered on the event instead.
  // Co-presented events count for every presenter named on them.
  const organizerEvents = useMemo(() => {
    const org = organizer || nameOnly;
    if (!org) return [];
    const selfRegistered = !!org.status && org.id === org.userId;
    return allEvents.filter((evt: any) =>
      (selfRegistered && evt.organizerId === org.userId) || (!!org.companyName && namedOnEvent(evt, org.companyName)),
    );
  }, [organizer, nameOnly, allEvents]);
  // Upcoming soonest first; past ones newest first, as a track record.
  const upcomingEvents = useMemo(
    () => organizerEvents.filter((e) => !isPastEvent(e)).sort((a, b) => eventSortTime(a) - eventSortTime(b)),
    [organizerEvents],
  );
  const pastEvents = useMemo(
    () => organizerEvents.filter((e) => isPastEvent(e)).sort((a, b) => eventSortTime(b) - eventSortTime(a)),
    [organizerEvents],
  );

  const socials = SOCIALS.map((sl) => ({ ...sl, href: webLink(organizer?.socialLinks?.[sl.key]) })).filter((sl) => sl.href);

  const shownOrg = organizer || nameOnly;
  // A new organiser shouldn't open with "0 followers · 0 events".
  const stats = [
    { label: 'Upcoming events', value: upcomingEvents.length },
    { label: 'Past events', value: pastEvents.length },
    ...(isNameOnly ? [] : [{ label: followerCount === 1 ? 'Follower' : 'Followers', value: followerCount }]),
  ].filter((s) => s.value > 0);

  if (loading || (!shownOrg && allEvents.length === 0)) {
    return (
      <div className="jz-page bg-white min-h-[60vh] flex items-center justify-center">
        <Loader2 className="w-7 h-7 animate-spin text-black" />
      </div>
    );
  }

  if (!shownOrg) {
    return (
      <div className="jz-page bg-white min-h-[60vh] flex flex-col items-center justify-center px-4 text-center">
        <Building2 className="w-8 h-8" />
        <h1 className="font-display font-bold text-2xl mt-4">Organiser not found</h1>
        <p className="text-sm text-[#666] mt-2">This profile may have been removed.</p>
        <button
          onClick={() => navigate('/organizers')}
          className="mt-6 bg-black text-white text-sm font-bold px-6 py-3.5 cursor-pointer hover:bg-neutral-800 transition-colors"
        >
          Browse all organisers
        </button>
      </div>
    );
  }

  return (
    <div className="jz-page bg-white min-h-screen text-black pb-24" id={`organizer-detail-${shownOrg.id}`}>

      {/* ── HERO — black band with optional banner ─────────────── */}
      <section className="bg-black text-white relative overflow-hidden">
        {shownOrg.bannerUrl && (
          <div className="absolute inset-0">
            <img
              src={shownOrg.bannerUrl}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-80"
            />
            {/* Dark only where the text sits: the bottom and the left. */}
            <div className="absolute inset-0 bg-gradient-to-t from-black via-black/45 to-black/5" />
            <div className="absolute inset-0 bg-gradient-to-r from-black/60 via-black/15 to-transparent" />
          </div>
        )}
        <GlowField tone="dark" />

        <div
          className={`max-w-7xl mx-auto px-4 sm:px-6 md:px-8 pb-14 sm:pb-20 relative z-10 ${
            shownOrg.bannerUrl ? 'pt-14 sm:pt-32 [text-shadow:0_1px_12px_rgba(0,0,0,0.45)]' : 'pt-14 sm:pt-20'
          }`}
        >
          <button
            onClick={() => navigate('/organizers')}
            className="flex items-center gap-2 text-white/60 hover:text-white text-sm font-bold transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" /> All organisers
          </button>

          <div className="flex flex-col md:flex-row md:items-end justify-between gap-10 mt-10">
            {/* Identity */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-7">
              <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-full overflow-hidden shrink-0 border border-white/20 bg-[#111] flex items-center justify-center">
                {shownOrg.logoUrl ? (
                  <img src={shownOrg.logoUrl} alt={shownOrg.companyName} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                ) : (
                  <Building2 className="w-10 h-10 text-[#ffed00]" />
                )}
              </div>
              <div>
                <span className={`${overline} text-[#ffed00]`}>Event organiser</span>
                <h1 className="font-display font-bold text-4xl sm:text-5xl leading-[0.95] tracking-tight mt-2">
                  {shownOrg.companyName}
                </h1>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mt-4 text-sm text-white/70">
                  {shownOrg.location && (
                    <span className="flex items-center gap-1.5"><MapPin className="w-4 h-4" /> {shownOrg.location}</span>
                  )}
                  {webLink(shownOrg.website) && (
                    <a
                      href={webLink(shownOrg.website)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1.5 hover:text-white transition-colors"
                    >
                      <Globe className="w-4 h-4" /> {shownOrg.website.replace(/^https?:\/\//, '')}
                    </a>
                  )}
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center gap-3 shrink-0">
              {!isNameOnly && (
              <button
                onClick={handleToggleFollow}
                disabled={followBusy}
                className={`h-12 px-7 text-sm font-bold cursor-pointer transition-colors disabled:opacity-60 flex items-center gap-2 ${
                  isFollowing
                    ? 'bg-black text-white border border-white hover:bg-white/10'
                    : 'bg-[#ffed00] text-black hover:bg-[#e6d200]'
                }`}
              >
                {isFollowing ? (<><Check className="w-4 h-4 stroke-[3]" /> Following</>) : 'Follow'}
              </button>
              )}
              {shownOrg.email && (
                <a
                  href={`mailto:${shownOrg.email}`}
                  className="h-12 px-7 bg-black text-white border border-white text-sm font-bold cursor-pointer hover:bg-white/10 transition-colors flex items-center"
                >
                  Contact
                </a>
              )}
              <button
                onClick={handleShare}
                className="h-12 w-12 bg-black text-white border border-white flex items-center justify-center cursor-pointer hover:bg-white/10 transition-colors relative"
                title="Copy profile link"
              >
                {copied && (
                  <span className="absolute -top-9 left-1/2 -translate-x-1/2 bg-white text-black text-[10px] font-bold py-1 px-3 whitespace-nowrap">
                    Link copied
                  </span>
                )}
                <Share2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Stats — live numbers only, and only those above zero */}
          {stats.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-y-6 border-t border-white/20 mt-12 pt-8">
              {stats.map((s) => (
                <div key={s.label} className="pr-4 sm:px-10 sm:first:pl-0 sm:border-r sm:border-white/20 sm:last:border-r-0">
                  <div className={`${overline} text-white/70`}>{s.label}</div>
                  <div className="font-display font-bold text-2xl sm:text-3xl mt-2">{s.value.toLocaleString()}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ── BODY ──────────────────────────────────────────────── */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 py-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">

          {/* LEFT — about + events */}
          <div className="lg:col-span-8 space-y-14">

            {/* About — only when a description was added */}
            {shownOrg.description && (
              <section>
                <h2 className="font-display font-bold text-2xl leading-[0.95] border-b border-black pb-4">
                  About {shownOrg.companyName}
                </h2>
                <p className="text-base text-[#222] leading-relaxed mt-6 whitespace-pre-line">
                  {shownOrg.description}
                </p>
              </section>
            )}

            {/* Specialties — only when added */}
            {(shownOrg.specialties?.length || 0) > 0 && (
              <section>
                <h2 className="font-display font-bold text-2xl leading-[0.95] border-b border-black pb-4">What they do</h2>
                <div className="flex flex-wrap gap-px bg-[#e4e4e4] border border-[#e4e4e4] mt-8 w-fit">
                  {shownOrg.specialties!.map((s) => (
                    <span key={s} className="bg-white px-5 py-3 text-sm font-bold">{s}</span>
                  ))}
                </div>
              </section>
            )}

            {/* Events */}
            <section>
              <h2 className="font-display font-bold text-2xl leading-[0.95] border-b border-black pb-4">
                Events by {shownOrg.companyName}
              </h2>
              {upcomingEvents.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 mt-8">
                  {upcomingEvents.map((evt) => (
                    <EventCard
                      key={evt.id}
                      event={evt}
                      onBook={(e) => navigate('/checkout', { state: { event: e, quantity: 1, tier: 'general' } })}
                      onViewDetail={(e) => navigate(eventPath(e))}
                    />
                  ))}
                </div>
              ) : (
                <div className="border border-[#f2f2f2] py-16 text-center mt-8">
                  <p className="font-bold">No upcoming events right now.</p>
                  <p className="text-sm text-[#666] mt-2">{isNameOnly ? `New shows from ${shownOrg.companyName} will appear here.` : `Follow ${shownOrg.companyName} to hear about their next show first.`}</p>
                </div>
              )}
            </section>

            {/* Past events — their track record */}
            {pastEvents.length > 0 && (
              <section>
                <h2 className="font-display font-bold text-2xl leading-[0.95] border-b border-black pb-4">Past events</h2>
                <div className="mt-4">
                  {pastEvents.slice(0, 12).map((evt) => (
                    <button
                      key={evt.id}
                      type="button"
                      onClick={() => navigate(eventPath(evt))}
                      className="w-full flex items-center gap-4 py-4 border-b border-[#f2f2f2] text-left cursor-pointer group"
                    >
                      <span className="w-16 h-16 bg-[#f7f7f7] overflow-hidden shrink-0">
                        {evt.image && <img src={evt.image} alt="" referrerPolicy="no-referrer" loading="lazy" className="w-full h-full object-cover" />}
                      </span>
                      <span className="min-w-0">
                        <span className="font-bold block truncate group-hover:underline underline-offset-2">{evt.title}</span>
                        <span className="text-sm text-[#666] block truncate">
                          {[evt.fullDate || [evt.date, evt.year].filter(Boolean).join(' '), evt.location].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* RIGHT — contact rail */}
          <div className="lg:col-span-4 lg:sticky lg:top-[calc(80px+var(--promo-h,0px))] lg:self-start space-y-6">

            {/* Contact tile — only rows that exist */}
            {(shownOrg.email || shownOrg.phone || webLink(shownOrg.website) || socials.length > 0) && (
              <div className="border border-black">
                <div className="px-6 py-5 border-b border-[#f2f2f2]">
                  <span className={`${overline} text-[#666]`}>Get in touch</span>
                </div>
                {shownOrg.email && (
                  <a href={`mailto:${shownOrg.email}`} className="flex items-center gap-3 px-6 py-4 border-b border-[#f2f2f2] hover:bg-[#f7f7f7] transition-colors">
                    <Mail className="w-4 h-4 shrink-0" />
                    <span className="text-sm font-bold truncate">{shownOrg.email}</span>
                  </a>
                )}
                {shownOrg.phone && (
                  <a href={`tel:${shownOrg.phone}`} className="flex items-center gap-3 px-6 py-4 border-b border-[#f2f2f2] hover:bg-[#f7f7f7] transition-colors">
                    <PhoneCall className="w-4 h-4 shrink-0" />
                    <span className="text-sm font-bold">{shownOrg.phone}</span>
                  </a>
                )}
                {webLink(shownOrg.website) && (
                  <a href={webLink(shownOrg.website)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 px-6 py-4 border-b border-[#f2f2f2] hover:bg-[#f7f7f7] transition-colors">
                    <Globe className="w-4 h-4 shrink-0" />
                    <span className="text-sm font-bold truncate">{shownOrg.website!.replace(/^https?:\/\//, '')}</span>
                  </a>
                )}
                {socials.map((sl) => (
                  <a key={sl.key} href={sl.href} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 px-6 py-4 border-b border-[#f2f2f2] last:border-b-0 hover:bg-[#f7f7f7] transition-colors">
                    <ExternalLink className="w-4 h-4 shrink-0" />
                    <span className="text-sm font-bold">{sl.label}</span>
                  </a>
                ))}
              </div>
            )}

            {/* List-your-event tile — the one yellow moment */}
            <div className="bg-[#ffed00] text-black p-7">
              <span className={`${overline} text-black/60`}>Are you an organiser?</span>
              <h3 className="font-display font-bold text-2xl leading-[0.95] mt-2">
                Put your event on Jazba Tickets.
              </h3>
              <p className="text-sm text-black/70 mt-3">
                List your show, sell tickets securely and get your own organiser profile — free to start.
              </p>
              <button
                onClick={() => navigate('/for-organizers')}
                className="mt-5 bg-black text-white text-sm font-bold px-6 py-3.5 cursor-pointer hover:bg-neutral-800 transition-colors"
              >
                Talk to us
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
