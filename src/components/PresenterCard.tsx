import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { EventItem, isPastEvent } from '../types';
import type { OrganizerProfile } from '../services/backendService';
import { eventBelongsTo, resolveEventOrganizer, sameOrganizerName } from '../organizerLookup';
import { useFollow } from '../useFollow';

const overline = 'text-[10px] font-bold tracking-[0.18em] uppercase';

/**
 * One presenter of an event — the organiser or a co-presenter — in the
 * "Presented by" section. It finds the presenter's public organiser profile
 * itself (by account, or by name), so a logo, bio, followers and Follow
 * button appear on their own as soon as that profile is filled in. Until
 * then it shows the name, logo and bio written on the event.
 */
export default function PresenterCard({
  name,
  organizerId,
  bio,
  imageUrl,
  eyebrow,
  attached = false,
  allEvents,
  currentEventId,
  onRequireLogin,
}: {
  name: string;
  organizerId?: string;
  bio?: string;
  imageUrl?: string;
  /** Small label above the name, e.g. "Also presented by". */
  eyebrow?: string;
  /** Joined to the card above it (no gap, shared border). */
  attached?: boolean;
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

  const follow = useFollow('organizer', profile?.id || '', onRequireLogin);

  // The event's own logo / bio describe the named presenter — use them only
  // when the profile found is that same presenter and leaves them empty.
  const sameAsNamed = !profile || sameOrganizerName(profile.companyName, name);
  const shownName = profile?.companyName || name;
  const shownBio = profile?.description || (sameAsNamed ? bio : '') || '';
  const shownImage = profile?.logoUrl || (sameAsNamed ? imageUrl : '') || '';

  // An event run by an organiser account may name someone else: wait for the
  // account's profile rather than flash the wrong name first.
  if (organizerId && !resolved) {
    return (
      <div className={`border border-[#e4e4e4] p-6 sm:p-8 ${attached ? 'border-t-0' : 'mt-8'}`}>
        <div className="flex items-center gap-5">
          <div className="w-14 h-14 rounded-full bg-[#f2f2f2] animate-pulse shrink-0" />
          <div className="h-5 w-48 bg-[#f2f2f2] animate-pulse" />
        </div>
      </div>
    );
  }

  const upcoming = allEvents.filter(
    (e) =>
      e.id !== currentEventId &&
      !isPastEvent(e) &&
      (profile ? eventBelongsTo(e as EventItem & { organizerId?: string }, profile) : sameOrganizerName(e.organizerName, name)),
  ).length;

  return (
    <div className={`border border-[#e4e4e4] p-6 sm:p-8 ${attached ? 'border-t-0' : 'mt-8'}`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div className="flex items-center gap-5 min-w-0">
          <div
            className={`overflow-hidden shrink-0 flex items-center justify-center ${
              shownImage ? 'w-20 h-20 bg-black' : 'w-14 h-14 rounded-full bg-[#f2f2f2]'
            }`}
          >
            {shownImage ? (
              // Logos are rarely square — fit the whole mark instead of cropping it.
              <img src={shownImage} alt={shownName} referrerPolicy="no-referrer" className="w-full h-full object-contain p-2" />
            ) : (
              <span className="font-bold text-lg">{shownName.charAt(0)}</span>
            )}
          </div>
          <div className="min-w-0">
            {eyebrow && <span className={`${overline} text-[#8a8a8a] block mb-1`}>{eyebrow}</span>}
            <h4 className="font-display font-bold text-lg flex items-center gap-2">
              {shownName}
              <span className="bg-[#ffed00] p-0.5" title="Verified organiser">
                <Check className="w-3.5 h-3.5 text-black" />
              </span>
            </h4>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mt-1.5 text-sm text-[#666]">
              {profile && follow.count !== null && (
                <span>{follow.count.toLocaleString()} follower{follow.count === 1 ? '' : 's'}</span>
              )}
              {upcoming > 0 && <span>{upcoming} more upcoming</span>}
              {profile?.id && (
                <Link
                  to={`/organizers/${encodeURIComponent(profile.id)}`}
                  className="font-bold text-black underline underline-offset-2 hover:text-[#666]"
                >
                  View organiser
                </Link>
              )}
            </div>
          </div>
        </div>

        {profile?.id && (
          <button
            onClick={follow.toggle}
            disabled={follow.busy}
            className={`shrink-0 px-6 py-3 text-sm font-bold cursor-pointer transition-colors disabled:opacity-60 ${
              follow.following ? 'bg-white text-black border border-black hover:bg-[#f7f7f7]' : 'bg-black text-white hover:bg-neutral-800'
            }`}
          >
            {follow.following ? 'Following' : 'Follow'}
          </button>
        )}
      </div>

      {shownBio && <p className="text-sm text-[#666] leading-relaxed border-t border-[#f2f2f2] mt-6 pt-5">{shownBio}</p>}
    </div>
  );
}
