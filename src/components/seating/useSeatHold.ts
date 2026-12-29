import { useCallback, useEffect, useState } from 'react';
import { holdSeats } from '../../services/seatingService';

export interface SeatHold {
  state: 'none' | 'loading' | 'ok' | 'expired' | 'failed';
  /** The places kept, by id (standing places now have one each). */
  seats?: string[];
  label: string;
  error: string;
  /** "12:05", or '' when nothing runs out. */
  timeLeft: string;
  retry: () => void;
}

/** Keeps the buyer's chosen seats while they're at the checkout. */
export function useSeatHold(eventId: string, seated: boolean, tier: string, quantity: number, wanted: string[]): SeatHold {
  const [held, setHeld] = useState<{ state: SeatHold['state']; seats?: string[]; label: string; error: string; until: number }>({
    state: seated ? 'loading' : 'none', label: '', error: '', until: 0,
  });
  const [now, setNow] = useState(Date.now());
  const key = wanted.join(',');

  const take = useCallback(async (isCurrent: () => boolean) => {
    setHeld((h) => ({ ...h, state: 'loading', error: '' }));
    try {
      const r = await holdSeats(eventId, tier, quantity, key ? key.split(',') : []);
      if (!isCurrent()) return;
      const at = Date.now();
      setNow(at);
      setHeld({ state: 'ok', seats: r.seats.map((s) => s.id), label: r.label, error: '', until: r.minutes ? at + r.minutes * 60000 : 0 });
    } catch (err: any) {
      if (isCurrent()) setHeld({ state: 'failed', label: '', error: err?.message || 'Your seats couldn’t be kept. Please choose them again.', until: 0 });
    }
  }, [eventId, tier, quantity, key]);

  useEffect(() => {
    if (!seated) return;
    let current = true;
    void take(() => current);
    return () => { current = false; };
  }, [seated, take]);

  useEffect(() => {
    if (!held.until || held.state !== 'ok') return;
    const t = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= held.until) setHeld((h) => ({ ...h, state: 'expired' }));
    }, 1000);
    return () => clearInterval(t);
  }, [held.until, held.state]);

  const s = Math.max(0, Math.round((held.until - now) / 1000));
  return {
    state: held.state,
    seats: held.seats,
    label: held.label,
    error: held.error,
    timeLeft: held.until && held.state === 'ok' ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '',
    retry: () => void take(() => true),
  };
}
