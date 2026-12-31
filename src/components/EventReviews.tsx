import React, { useEffect, useState } from 'react';
import { Star } from 'lucide-react';

interface Data { count: number; average: number; reviews: { rating: number; text: string; name: string; eventTitle: string; at: string }[] }

const Stars = ({ n }: { n: number }) => (
  <span className="flex gap-0.5" role="img" aria-label={`${n} out of 5 stars`}>
    {[1, 2, 3, 4, 5].map((i) => <Star key={i} className={`w-4 h-4 ${i <= Math.round(n) ? 'fill-[#ffed00] text-black' : 'text-[#c4c4c4]'}`} />)}
  </span>
);

/** Reviews by people who had a ticket. Shows nothing until there is one. */
export default function EventReviews({ eventId, organizerId }: { eventId?: string; organizerId?: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [all, setAll] = useState(false);
  const query = eventId ? `eventId=${encodeURIComponent(eventId)}` : organizerId ? `organizerId=${encodeURIComponent(organizerId)}` : '';
  useEffect(() => {
    let on = true;
    setData(null);
    if (query) fetch(`/api/reviews?${query}`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (on) setData(d); }, () => undefined);
    return () => { on = false; };
  }, [query]);
  if (!data?.count) return null;
  return (
    <section>
      <h2 className="font-display font-bold text-2xl leading-[0.95]">{organizerId ? 'Reviews of this organiser’s events' : 'Reviews'}</h2>
      <p className="flex items-center gap-2 mt-3 text-sm"><Stars n={data.average} /> <span className="font-bold">{data.average}</span> <span className="text-[#666]">from {data.count} {data.count === 1 ? 'ticket holder' : 'ticket holders'}</span></p>
      <ul className="mt-2">
        {data.reviews.slice(0, all ? 30 : 4).map((r, i) => (
          <li key={i} className="py-3">
            <Stars n={r.rating} />
            {r.text && <p className="text-sm leading-relaxed mt-1.5 whitespace-pre-line">{r.text}</p>}
            <p className="text-xs text-[#666] mt-1.5">{r.name}{organizerId ? ` · ${r.eventTitle}` : ''}</p>
          </li>
        ))}
      </ul>
      {!all && data.reviews.length > 4 && <button type="button" onClick={() => setAll(true)} className="text-sm font-bold underline underline-offset-2 cursor-pointer">Show more reviews</button>}
    </section>
  );
}
