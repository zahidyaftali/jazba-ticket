// The event details Google reads to show dates, venues and prices in search
// (schema.org/Event as JSON-LD). Used by the page in the browser and by the
// version of the page the server gives to crawlers.
import { clockTime, eventFirstDay, eventLastDay, eventPlace, placeTimeZone, zoneOffset } from './eventDay.js';
import { descriptionText } from './descriptionText.js';

const SITE = 'https://jazbatickets.com';
const RATES: Record<string, number> = { USD: 1, GBP: 0.78, PKR: 280 };

export function absoluteUrl(src: unknown): string {
  const s = String(src || '');
  return s.startsWith('/') ? `${SITE}${s}` : /^https?:\/\//i.test(s) ? s : '';
}

/** null when the event has no readable date or place: Google rejects those. */
export function eventJsonLd(ev: Record<string, any>, url: string): Record<string, unknown> | null {
  const day = eventFirstDay(ev);
  const place = eventPlace(ev);
  if (!day || !place || !ev.title) return null;
  const zone = placeTimeZone(place);
  const time = clockTime(ev.time || ev.startTime);
  const last = eventLastDay(ev);
  const pakistan = zone === 'Asia/Karachi';
  const currency = ev.priceCurrency === 'GBP' ? 'GBP' : pakistan ? 'PKR' : 'GBP';
  const prices: number[] = (Array.isArray(ev.ticketOptions) && ev.ticketOptions.length ? ev.ticketOptions.map((o: any) => Number(o?.price)) : [Number(ev.tierPrices?.general || ev.price)])
    .filter((p: number) => p > 0)
    .map((p: number) => Math.round(p * RATES[currency] * (currency === 'PKR' ? 1 : 100)) / (currency === 'PKR' ? 1 : 100));
  const parts = place.split(',').map((p) => p.trim()).filter(Boolean);
  const country = pakistan ? 'PK' : zone === 'Asia/Dubai' ? 'AE' : 'GB';
  const image = absoluteUrl(ev.image || ev.bannerImage);
  const acts = (Array.isArray(ev.lineup) ? ev.lineup : []).map((a: any) => a?.name).filter(Boolean).slice(0, 10);
  return {
    '@context': 'https://schema.org',
    '@type': ev.category === 'music' ? 'MusicEvent' : 'Event',
    name: ev.title,
    startDate: time ? `${day}T${time}:00${zoneOffset(day, zone)}` : day,
    ...(last > day ? { endDate: last } : {}),
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type': 'Place',
      name: parts[0],
      address: { '@type': 'PostalAddress', ...(parts.length > 1 ? { streetAddress: parts.slice(0, -1).join(', ') } : {}), addressLocality: parts[parts.length - 1], addressCountry: country },
    },
    ...(image ? { image: [image] } : {}),
    description: descriptionText(String(ev.description || ev.title)).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 500),
    ...(prices.length
      ? { offers: { '@type': 'AggregateOffer', url, priceCurrency: currency, lowPrice: Math.min(...prices), highPrice: Math.max(...prices), availability: 'https://schema.org/InStock' } }
      : {}),
    ...(acts.length ? { performer: acts.map((name: string) => ({ '@type': 'PerformingGroup', name })) } : {}),
    organizer: { '@type': 'Organization', name: ev.organizerName || 'Jazba Tickets', url: SITE },
    url,
  };
}

/** Safe inside a <script> tag. */
export const jsonLdText = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c');
