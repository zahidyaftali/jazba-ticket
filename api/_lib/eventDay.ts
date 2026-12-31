// Which day an event is on, in its own time zone, from the display fields
// events carry ("16 January 2027", or "16 Jan" + "2027"). The server's
// counterpart of src/eventDates.ts.
import type { DocData } from './firestoreAdmin.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** yyyy-mm-dd, or '' when the date can't be read. */
export function parseDay(...texts: unknown[]): string {
  for (const t of texts) {
    if (typeof t !== 'string') continue;
    const iso = t.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
    if (iso) return iso[0];
    const m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})[A-Za-z]*\.?,?\s+(20\d{2})\b/);
    const month = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
    if (m && month >= 0 && Number(m[1]) >= 1 && Number(m[1]) <= 31) return `${m[3]}-${pad(month + 1)}-${pad(Number(m[1]))}`;
  }
  return '';
}

export function eventFirstDay(ev: DocData | Record<string, any>): string {
  return parseDay(ev.fullDate, `${ev.date || ''} ${ev.year || ''}`, ev.date);
}

export function eventLastDay(ev: DocData | Record<string, any>): string {
  const first = eventFirstDay(ev);
  const last = parseDay(ev.endsOn);
  return last && last > first ? last : first;
}

export const eventPlace = (ev: Record<string, any>): string =>
  String(ev.location || [ev.venue, ev.city].filter(Boolean).join(', ') || '').trim();

export function placeTimeZone(place: string): string {
  const has = (words: string) => new RegExp(`\\b(${words})\\b`, 'i').test(place);
  if (has('pakistan|lahore|islamabad|karachi|rawalpindi|peshawar|faisalabad|multan|quetta|sialkot|gujranwala')) return 'Asia/Karachi';
  if (has('uae|dubai|abu dhabi|sharjah')) return 'Asia/Dubai';
  return 'Europe/London';
}

export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Whole days from today (at the venue) to a yyyy-mm-dd day; NaN when unknown. */
export function daysUntil(day: string, timeZone: string, now = new Date()): number {
  if (!day) return NaN;
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${todayIn(timeZone, now)}T00:00:00Z`)) / 86400000);
}

/** The first clock time in a time field ("Doors 18:00", "7:30 PM"), as HH:MM. */
export function clockTime(text: unknown): string {
  const m = String(text || '').match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\b/i);
  if (!m || (!m[2] && !m[3])) return '';
  let h = Number(m[1]);
  if (m[3]) h = (h % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0);
  return h > 23 || Number(m[2] || 0) > 59 ? '' : `${pad(h)}:${m[2] || '00'}`;
}

/** "+05:00" for a zone on a day. */
export function zoneOffset(day: string, timeZone: string): string {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(new Date(`${day}T12:00:00Z`)).find((p) => p.type === 'timeZoneName')?.value || '';
  return name.replace('GMT', '') || '+00:00';
}
