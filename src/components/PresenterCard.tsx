import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { EventItem, isPastEvent } from '../types';
import type { OrganizerProfile } from '../services/backendService';
import { eventBelongsTo, namedOnEvent, organizerSlug, resolveEventOrganizer, sameOrganizerName } from '../organizerLookup';

/**
 * One presenter of an event, as its own card in the "Presented by" section:
 * logo, name, bio and a View organiser button. It finds
 * the presenter's public organiser profile itself (by account, or by name),
 * so the profile's logo, bio and buttons appear on their own as soon as that
 * profile exists. Until then it shows the name, logo and bio written on the
 * event.
 */
export default function PresenterCard({
  name,
  organizerId,
  bio,
  imageUrl,
  allEvents,
  currentEventId,
  onRequireLogin,
}: {
  name: string;
  organizerId?: string;
  bio?: string;
  imageUrl?: string;
  allEvents: EventItem[];
  currentEventId: string;
  onRequireLogin?: () => void;
}) {
  const [profile, setProfile] = useState<OrganizerProfile | null>(null);
  const [resolved, setResolved] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setProfile(null);
    setResolved(false);
    resolveEventOrganizer({ organizerName: name, organizerId }).then((p) => {
      if (!cancelled) {
        setProfile(p);
        setResolved(true);
      }
    });
    return () => { cancelled = true; };
  }, [name, organizerId]);

  // The logo / bio written on the event describe the named presenter — use
  // them only when the profile found is that same presenter and leaves them empty.
  const sameAsNamed = !profile || sameOrganizerName(profile.companyName, name);
  const shownName = profile?.companyName || name;
  const shownBio = profile?.description || (sameAsNamed ? bio : '') || '';
  const shownImage = profile?.logoUrl || (sameAsNamed ? imageUrl : '') || '';

  const card = 'bg-white border border-[#e4e4e4] p-6 sm:p-8';

  // An event run by an organiser account may name someone else: wait for the
  // account's profile rather than flash the wrong name first.
  if (organizerId && !resolved) {
    return (
      <div className={card}>
        <div className="flex items-center gap-5">
          <div className="w-20 h-20 bg-[#f2f2f2] animate-pulse shrink-0" />
          <div className="h-5 w-48 bg-[#f2f2f2] animate-pulse" />
        </div>
      </div>
    );
  }

  const upcoming = allEvents.filter(
    (e) =>
      e.id !== currentEventId &&
      !isPastEvent(e) &&
      (profile ? eventBelongsTo(e as EventItem & { organizerId?: string }, profile) || namedOnEvent(e, profile.companyName) : namedOnEvent(e, name)),
  ).length;
  // No profile yet: a page built from the events that name them.
  const profileUrl = profile?.id ? `/organizers/${encodeURIComponent(profile.id)}` : organizerSlug(name) ? `/organizers/${organizerSlug(name)}` : '';

  return (
    <div className={card}>
      <div className="flex flex-col sm:flex-row sm:items-center gap-5 sm:gap-6">
        <div className="w-20 h-20 shrink-0 bg-black flex items-center justify-center overflow-hidden">
          {shownImage ? (
            // Logos are rarely square — fit the whole mark instead of cropping it.
            <img src={shownImage} alt={shownName} referrerPolicy="no-referrer" className="w-full h-full object-contain p-2" />
          ) : (
            <span className="font-display font-bold text-2xl text-[#ffed00]">{shownName.charAt(0)}</span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <h4 className="font-display font-bold text-lg leading-snug">
            {shownName}
            <span className="inline-flex align-middle bg-[#ffed00] p-0.5 ml-2 -mt-0.5" title="Verified organiser">
              <Check className="w-3.5 h-3.5 text-black" />
            </span>
          </h4>
          {upcoming > 0 && <p className="mt-1.5 text-sm text-[#666]">{upcoming} more upcoming</p>}
        </div>

        {profileUrl && (
          <div className="shrink-0">
            <Link
              to={profileUrl}
              className="px-5 py-3 text-sm font-bold bg-black text-white hover:bg-neutral-800 inline-flex items-center gap-2"
            >
              View organiser <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        )}
      </div>

      {shownBio && <p className="text-sm text-[#666] leading-relaxed border-t border-[#f2f2f2] mt-6 pt-5">{shownBio}</p>}
    </div>
  );
}
