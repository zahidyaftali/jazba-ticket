import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Banknote,
  CalendarDays,
  Check,
  ChevronDown,
  CircleCheck,
  CircleX,
  CreditCard,
  Download,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Minus,
  Plus,
  Search,
  SearchX,
  Share,
  TicketPlus,
  Undo2,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { accountEmail, auth, onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from '../firebase';
import { getEvents, getPublishedEvents, getUserProfile, isUserBootstrappedAdmin, type Booking, type TicketPass } from '../services/backendService';
import { getOrganizerEvents } from '../services/organizerService';
import { getWordPressEvents } from '../services/wordpressEventsService';
import { getEventTimestamp, passPeople, peoplePerPass, ticketSeat, tierDisplayName, type EventItem } from '../types';
import { money } from '../components/admin/ui';
import brandMark from '../../assets/images/Favicon.png';
import { QrCamera } from './QrCamera';
import { CheckInConflict, checkInPeople, checkInWithoutPasses, cleanCode, findGuests, lookupCode, watchEventCheckIns, watchStaffEvents, type EventCheckIns, type OrderLookup } from './checkIn';
import { doorSale, doorSetup, newSaleKey, undoCheckIn, type DoorSaleResult, type DoorSetup } from './doorApi';
import { isTwoStepCancel, useTwoStepGate } from '../components/TwoStep';
import { feedback, isSoundOn, setSoundOn, unlockAudio, useInstallPrompt, useScannerKeyboard, type Feedback } from './feedback';

const overline = 'text-[10px] font-bold tracking-[0.18em] uppercase';
/** Shown on screen, so door staff can tell the phone runs the latest app. */
const SCAN_VERSION = 'Version 6 · door tools';
/** Door staff may undo a check-in this recent (api/_lib/doorTools.ts). */
const STAFF_UNDO_WINDOW_MS = 30 * 60 * 1000;
const SAFE_TOP = { paddingTop: 'env(safe-area-inset-top)' } as const;
const SAFE_BOTTOM = { paddingBottom: 'max(14px, env(safe-area-inset-bottom))' } as const;

function load(key: string): string {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}
function save(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // fine: the choice just isn't remembered
  }
}

// ── App: sign-in gate ─────────────────────────────────────────────────────

type Stage = 'checking' | 'signed-out' | 'denied' | 'ready';

/** Who may use the scanner: admins, door staff logins (check-in only) and
 *  organisers (check-in at their own events only, same limits as staff). */
type ScanRole = 'admin' | 'staff' | 'organizer';

/** An organiser's scanner list is their own events — the server refreshes it. */
async function refreshOrganizerScanAccess(u: User): Promise<void> {
  try {
    const idToken = await u.getIdToken();
    await fetch('/api/organizer-tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken, action: 'scanner-access' }),
    });
  } catch (err) {
    console.warn('Could not refresh the organiser event list:', err);
  }
}

export default function ScannerApp() {
  const [stage, setStage] = useState<Stage>('checking');
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<ScanRole>('admin');

  useEffect(
    () =>
      onAuthStateChanged(auth, async (u) => {
        if (!u) {
          setUser(null);
          setStage((s) => (s === 'denied' ? 'denied' : 'signed-out'));
          return;
        }
        try {
          const profile = await getUserProfile(u.uid);
          const active = profile?.status !== 'suspended';
          if (isUserBootstrappedAdmin(accountEmail(u)) || (active && profile?.role === 'admin')) {
            setRole('admin');
            setUser(u);
            setStage('ready');
            return;
          }
          if (active && profile?.role === 'staff') {
            setRole('staff');
            setUser(u);
            setStage('ready');
            return;
          }
          if (active && profile?.role === 'organizer') {
            await refreshOrganizerScanAccess(u);
            setRole('organizer');
            setUser(u);
            setStage('ready');
            return;
          }
        } catch (err) {
          console.error('Scanner role check failed:', err);
        }
        // Not signed out: the sign-in is shared with the site's other tabs
        // (an organiser's portal, the admin portal). Signing in again switches.
        setStage('denied');
      }),
    [],
  );

  // Phones only allow sound after the first tap.
  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock);
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  if (stage === 'checking') {
    return (
      <div className="min-h-[100dvh] bg-black flex items-center justify-center">
        <Loader2 className="w-7 h-7 text-[#ffed00] animate-spin" />
      </div>
    );
  }
  if (stage !== 'ready' || !user) return <SignIn denied={stage === 'denied'} />;
  return <Scanner user={user} role={role} />;
}

function SignIn({ denied }: { denied: boolean }) {
  const gate = useTwoStepGate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await gate.run(() => signInWithEmailAndPassword(auth, email.trim(), password));
    } catch (err: any) {
      const code = err?.code || '';
      if (isTwoStepCancel(err)) {
        setBusy(false);
        return;
      }
      setError(
        code === 'auth/unsupported-second-factor'
          ? err.message
          : code === 'auth/network-request-failed'
          ? 'No internet connection. Connect and try again.'
          : code === 'auth/too-many-requests'
            ? 'Too many attempts. Wait a minute and try again.'
            : 'Wrong email or password.',
      );
      setBusy(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-black text-white flex flex-col" style={SAFE_TOP}>
      {gate.prompt}
      <div className="flex-1 flex flex-col justify-center px-6 py-10 max-w-sm w-full mx-auto">
        <img src={brandMark} alt="" className="w-14 h-14 object-contain" />
        <h1 className="font-display font-extrabold text-3xl leading-none mt-6">Jazba Scan</h1>
        <p className="text-white/60 text-sm mt-2">Ticket check-in at the door. Sign in with your door staff login, your organiser account or an admin account.</p>

        {(denied || error) && (
          <div className="mt-6 bg-[#2a1212] border-l-4 border-[#ef4444] px-3 py-3 text-sm font-bold flex gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#ef4444]" />
            <span>{error || 'That login can’t check tickets in. Use a door staff login, an approved organiser account or an admin account. A suspended login can’t sign in.'}</span>
          </div>
        )}

        <form onSubmit={submit} className="mt-6 space-y-4">
          <label className="block">
            <span className={`${overline} text-white/50 flex items-center gap-1.5 mb-2`}>
              <Mail className="w-3.5 h-3.5" /> Email
            </span>
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full bg-[#161616] border border-white/15 px-3 py-3.5 text-base text-white outline-none focus:border-[#ffed00]"
            />
          </label>
          <label className="block">
            <span className={`${overline} text-white/50 flex items-center gap-1.5 mb-2`}>
              <Lock className="w-3.5 h-3.5" /> Password
            </span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full bg-[#161616] border border-white/15 px-3 py-3.5 text-base text-white outline-none focus:border-[#ffed00]"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 bg-[#ffed00] text-black font-bold py-4 text-base cursor-pointer disabled:opacity-60"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />} Sign in
          </button>
        </form>
      </div>
      <div className="px-6 max-w-sm w-full mx-auto" style={SAFE_BOTTOM}>
        <InstallTip />
        <p className="text-center text-[11px] text-white/35 mt-4">{SCAN_VERSION}</p>
      </div>
    </div>
  );
}

/** "Install this app" — Chrome's own prompt, or how to do it on an iPhone. */
function InstallTip() {
  const { installed, canPrompt, install, ios } = useInstallPrompt();
  const [hidden, setHidden] = useState(() => load('jazba-scan-install-tip') === 'hidden');
  if (installed || hidden) return null;
  const close = () => {
    save('jazba-scan-install-tip', 'hidden');
    setHidden(true);
  };
  return (
    <div className="bg-[#141414] border border-white/10 p-4 flex items-start gap-3 text-sm">
      <Download className="w-5 h-5 text-[#ffed00] shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <p className="font-bold">Install Jazba Scan on this phone</p>
        {canPrompt ? (
          <button type="button" onClick={install} className="mt-3 bg-[#ffed00] text-black font-bold px-4 py-2.5 cursor-pointer">
            Install app
          </button>
        ) : ios ? (
          <p className="text-white/60 mt-1 leading-relaxed">
            In Safari, tap <Share className="w-4 h-4 inline -mt-1" /> Share, then <b className="text-white">Add to Home Screen</b>.
          </p>
        ) : (
          <p className="text-white/60 mt-1 leading-relaxed">
            Open the browser menu (⋮) and tap <b className="text-white">Install app</b> or <b className="text-white">Add to Home screen</b>.
          </p>
        )}
      </div>
      <button type="button" onClick={close} aria-label="Hide" className="text-white/40 cursor-pointer p-1 -m-1">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

// ── What a scan found ─────────────────────────────────────────────────────

type Verdict = 'valid' | 'partial' | 'unpaid' | 'needs-admin' | 'used' | 'cancelled' | 'wrong-event' | 'not-found' | 'error';
const CAN_ADMIT: Verdict[] = ['valid', 'partial', 'unpaid'];

interface ScanView {
  code: string;
  verdict: Verdict;
  /** Why it can't be admitted, or what to watch out for. */
  reason: string;
  booking: Booking | null;
  passes: TicketPass[];
  /** Passes with people still to come in. */
  open: TicketPass[];
  /** The order has no passes saved; checking in creates them. */
  noPasses: boolean;
  /** People the ticket admits in all, already in, and still to come. */
  peopleTotal: number;
  peopleIn: number;
  peopleLeft: number;
  holder: { name: string; email: string; phone: string };
  event: { title: string; when: string; venue: string };
  tier: string;
  /** People per pass: 4 on a "Group of 4" package, else 1. */
  perTicket: number;
  seat: string;
  payment: string;
}

const realName = (n?: string) => (n && n.trim() && n.trim() !== 'Guest' ? n.trim() : '');

function eventWhen(e: EventItem | undefined, b: Booking | null): string {
  const date = e ? (e.fullDate && e.fullDate !== e.date ? e.fullDate : [e.date, e.year].filter(Boolean).join(' ')) : b?.eventDate || '';
  const time = e?.time || b?.eventTime || '';
  return [date, time].filter(Boolean).join(' · ');
}

function eventVenue(e: (EventItem & Record<string, any>) | undefined, b: Booking | null): string {
  if (e) return e.venue ? [e.venue, e.city].filter(Boolean).join(', ') : e.location || '';
  return b?.eventVenue || '';
}

const METHOD: Record<string, string> = {
  stripe: 'card, online',
  cash: 'cash',
  'bank-transfer': 'bank transfer',
  'card-in-person': 'card, in person',
  easypaisa: 'Easypaisa',
  jazzcash: 'JazzCash',
};

function paymentLabel(b: Booking): string {
  if (b.paymentMethod === 'complimentary') return 'Complimentary';
  if (b.paymentMethod === 'free' && b.paymentStatus === 'paid') return b.promoCode ? `Free (code ${b.promoCode})` : 'Free (100% code)';
  if (b.paymentStatus !== 'paid') return b.paymentStatus === 'failed' ? 'Payment failed' : 'Not paid yet';
  const amount = b.currency && b.currency !== 'USD' && typeof b.amountLocal === 'number' ? money(b.amountLocal, b.currency) : '';
  const method = METHOD[b.paymentMethod || ''] || b.paymentMethod || '';
  return ['Paid', amount, method ? `by ${method}` : ''].filter(Boolean).join(' ');
}

/** "today at 7:42 PM (5 min ago)" */
function whenLabel(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const day = d.toDateString() === new Date().toDateString() ? 'today' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const ago = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : mins < 12 * 60 ? `${Math.floor(mins / 60)} h ago` : '';
  return `${day} at ${time}${ago ? ` (${ago})` : ''}`;
}

/** `scanningFor`: the event chosen on the scanner, or '' for any event.
 *  `staff`: a door staff login, which can't admit unpaid tickets, can't
 *  create missing passes and can't read customer profiles. */
async function buildView(
  code: string,
  found: OrderLookup | null,
  events: Map<string, EventItem>,
  scanningFor: string,
  staff = false,
): Promise<ScanView> {
  const empty: ScanView = {
    code,
    verdict: 'not-found',
    reason: staff ? `No ticket for your events matches “${code}”. Do not admit.` : `No Jazba ticket matches “${code}”. Do not admit.`,
    booking: null,
    passes: [],
    open: [],
    noPasses: false,
    peopleTotal: 0,
    peopleIn: 0,
    peopleLeft: 0,
    holder: { name: '', email: '', phone: '' },
    event: { title: '', when: '', venue: '' },
    tier: '',
    perTicket: 1,
    seat: '',
    payment: '',
  };
  if (!found) return empty;

  const b = found.booking;
  const passes = found.passes;
  const eventId = b?.eventId || passes[0]?.eventId || '';
  const e = events.get(eventId);

  let name = realName(b?.billingName);
  let email = b?.billingEmail || '';
  let phone = b?.billingPhone || '';
  // Sent by a friend: the person at the door isn't the one who paid.
  const sent = found.passId && passes[0]?.transferredTo ? passes[0] : null;
  if (sent) {
    name = realName(sent.holderName) || 'Guest';
    email = sent.holderEmail || '';
    phone = '';
  }
  const uid = b?.userId || passes[0]?.userId || '';
  if ((!name || !email) && uid && !staff && !sent && !uid.startsWith('guest-')) {
    const u = await getUserProfile(uid).catch(() => null);
    name = name || realName(u?.name);
    email = email || u?.email || '';
    phone = phone || u?.phone || '';
  }

  const tier = b ? b.tierName || tierDisplayName(b.tier || b.ticketType || 'general', e) : 'Admission pass';
  const perTicket = b ? peoplePerPass(b, e) : Math.max(1, Number(passes[0]?.people) || 1);
  const counts = passes.map((p) => passPeople(p, perTicket));
  const open = passes.filter((_, i) => counts[i].left > 0);
  const noPasses = !!b && passes.length === 0;
  const peopleTotal = noPasses
    ? Math.max(1, Number(b?.quantity) || 1) * perTicket
    : counts.reduce((n, c, i) => n + (passes[i].status === 'cancelled' ? 0 : c.total), 0);
  const peopleIn = counts.reduce((n, c) => n + c.inside, 0);
  const peopleLeft = noPasses ? peopleTotal : counts.reduce((n, c) => n + c.left, 0);
  const lastIn = passes
    .filter((p, i) => counts[i].inside > 0 && p.scannedAt)
    .sort((x, y) => (y.scannedAt || '').localeCompare(x.scannedAt || ''))[0];
  const title = e?.title || b?.eventTitle || 'Unknown event';

  let verdict: Verdict = 'valid';
  let reason = '';
  if (found.allSent && b?.bookingStatus !== 'cancelled') {
    verdict = 'used';
    reason = 'Every ticket in this order was sent to someone else. Ask for the QR code in their own email, and scan that.';
  } else if (sent?.movedTo || (found.passId && passes[0]?.movedTo)) {
    verdict = 'cancelled';
    reason = 'This ticket was sent to someone else, so this QR code no longer works. Do not admit.';
  } else if (b?.bookingStatus === 'cancelled' || (passes.length > 0 && passes.every((p) => p.status === 'cancelled'))) {
    verdict = 'cancelled';
    reason = 'This order was cancelled. Do not admit.';
  } else if (b?.paymentStatus === 'failed') {
    verdict = 'cancelled';
    reason = 'The payment for this order failed. Do not admit.';
  } else if (scanningFor && eventId !== scanningFor) {
    verdict = 'wrong-event';
    const when = eventWhen(e, b);
    reason = `This ticket is for ${title}${when ? ` (${when})` : ''}, not this event.`;
  } else if (!noPasses && peopleLeft === 0) {
    verdict = 'used';
    const all = peopleTotal > 1 ? `All ${peopleTotal} people are in. ` : '';
    reason = lastIn?.scannedAt
      ? `${all}Last check-in ${whenLabel(lastIn.scannedAt)}${lastIn.scannedBy ? ` by ${lastIn.scannedBy}` : ''}.`
      : `${all}This ticket has already been used.`;
  } else if (b && b.paymentStatus !== 'paid' && b.paymentMethod !== 'complimentary') {
    verdict = staff ? 'needs-admin' : 'unpaid';
    reason = staff
      ? 'Payment isn’t confirmed for this order. Don’t admit: send the guest to an admin.'
      : 'Payment isn’t confirmed for this order. Only admit once it’s paid.';
  } else if (staff && noPasses) {
    verdict = 'needs-admin';
    reason = 'This order has no admission passes saved, so door staff can’t check it in. Send the guest to an admin.';
  } else if (peopleIn > 0) {
    verdict = 'partial';
    reason = `${peopleIn} of ${peopleTotal} people already in${lastIn?.scannedAt ? ` (last ${whenLabel(lastIn.scannedAt)})` : ''}. ${peopleLeft} still to come in.`;
  } else {
    reason = 'Not used yet.';
  }

  return {
    code,
    verdict,
    reason,
    booking: b,
    passes,
    open,
    noPasses,
    peopleTotal,
    peopleIn,
    peopleLeft,
    holder: { name: name || (email ? email.split('@')[0] : 'Guest'), email, phone },
    event: { title, when: eventWhen(e, b), venue: eventVenue(e as any, b) },
    tier,
    perTicket,
    seat: (passes.length === 1 && passes[0].seat) || (b ? ticketSeat(b) : ''),
    payment: b ? paymentLabel(b) : '',
  };
}

function errorView(code: string, err?: unknown): ScanView {
  const denied = (err as { code?: string } | undefined)?.code === 'permission-denied';
  return {
    code,
    verdict: 'error',
    reason: denied
      ? 'This login isn’t allowed to check tickets. It may have been suspended. Ask an admin, or sign out and sign in again.'
      : navigator.onLine
        ? 'Couldn’t check this ticket. Scan it again in a moment.'
        : 'No internet connection. The scanner needs internet to check tickets.',
    booking: null,
    passes: [],
    open: [],
    noPasses: false,
    peopleTotal: 0,
    peopleIn: 0,
    peopleLeft: 0,
    holder: { name: '', email: '', phone: '' },
    event: { title: '', when: '', venue: '' },
    tier: '',
    perTicket: 1,
    seat: '',
    payment: '',
  };
}

const TONE: Record<Verdict, { title: string; band: string; icon: React.ComponentType<{ className?: string }>; sound: Feedback | null }> = {
  valid: { title: 'Valid ticket', band: 'bg-[#15803d] text-white', icon: CircleCheck, sound: 'beep' },
  partial: { title: 'Valid ticket', band: 'bg-[#15803d] text-white', icon: CircleCheck, sound: 'warn' },
  unpaid: { title: 'Not paid', band: 'bg-[#f59e0b] text-black', icon: AlertTriangle, sound: 'warn' },
  'needs-admin': { title: 'Ask an admin', band: 'bg-[#f59e0b] text-black', icon: AlertTriangle, sound: 'bad' },
  used: { title: 'Already used', band: 'bg-[#dc2626] text-white', icon: CircleX, sound: 'bad' },
  cancelled: { title: 'Cancelled', band: 'bg-[#dc2626] text-white', icon: Ban, sound: 'bad' },
  'wrong-event': { title: 'Wrong event', band: 'bg-[#dc2626] text-white', icon: CalendarDays, sound: 'bad' },
  'not-found': { title: 'Not found', band: 'bg-[#dc2626] text-white', icon: SearchX, sound: 'bad' },
  error: { title: 'Couldn’t check', band: 'bg-[#3f3f46] text-white', icon: WifiOff, sound: 'bad' },
};

interface RecentScan {
  key: string;
  at: number;
  code: string;
  name: string;
  verdict: Verdict | 'admitted' | 'undone' | 'sold';
  detail: string;
}

/** When a pass's latest check-in happened ('' if never). */
function lastCheckInAt(p: TicketPass): string {
  const list = Array.isArray(p.checkIns) ? p.checkIns : [];
  return (list.length ? list[list.length - 1]?.at : '') || p.scannedAt || '';
}

// ── Scanner ───────────────────────────────────────────────────────────────

function Scanner({ user, role }: { user: User; role: ScanRole }) {
  /** Recorded on every check-in. Security rules require the login's own email. */
  const staff = accountEmail(user) || user.uid;
  /** Door staff and organisers: only their own events, no unpaid admits. */
  const isStaff = role !== 'admin';
  const [events, setEvents] = useState<EventItem[]>([]);
  const [eventId, setEventId] = useState(() => load('jazba-scan-event'));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [stats, setStats] = useState<EventCheckIns | null>(null);
  const [looking, setLooking] = useState('');
  const [view, setView] = useState<ScanView | null>(null);
  /** People to let in now; 0 until door staff choose (tickets for more than one). */
  const [admitCount, setAdmitCount] = useState(0);
  const [confirmUnpaid, setConfirmUnpaid] = useState(false);
  const [admitting, setAdmitting] = useState(false);
  const [admitError, setAdmitError] = useState('');
  const [admitted, setAdmitted] = useState<{ name: string; people: number; left: number; tier: string } | null>(null);
  const [recent, setRecent] = useState<RecentScan[]>([]);
  const [phoneCount, setPhoneCount] = useState(0);
  const [manual, setManual] = useState('');
  const [sound, setSound] = useState(isSoundOn);
  /** Pass id whose check-in is being undone. */
  const [undoing, setUndoing] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [saleOpen, setSaleOpen] = useState(false);
  /** What the door may sell for the chosen event; reloaded after each sale. */
  const [door, setDoor] = useState<{ eventId: string; setup: DoorSetup } | null>(null);
  const [doorReload, setDoorReload] = useState(0);

  /** True from a scan until its result is closed: one ticket at a time. */
  const busy = useRef(false);
  const lastScan = useRef({ code: '', at: 0 });

  /** The event list, loading or loaded. A scan waits for it: it says how
   *  many people a group package admits. */
  const eventsLoad = useRef<Promise<Map<string, EventItem>> | null>(null);
  const loadEvents = useCallback(() => {
    // Admins see every event; door staff and organisers the ones on sale
    // (plus, for an organiser, their own).
    const site =
      role === 'admin'
        ? getEvents().catch(() => [] as EventItem[])
        : Promise.all([
            getPublishedEvents().catch(() => [] as EventItem[]),
            role === 'organizer' ? getOrganizerEvents(user.uid).catch(() => [] as EventItem[]) : Promise.resolve([] as EventItem[]),
          ]).then(([pub, own]) => [...own, ...pub]);
    const p = Promise.all([getWordPressEvents(), site]).then(([wp, site]) => {
      const m = new Map<string, EventItem>();
      for (const e of [...wp, ...site]) if (e?.id && !m.has(e.id)) m.set(e.id, e);
      setEvents([...m.values()]);
      return m;
    });
    eventsLoad.current = p;
    return p;
  }, [role, user.uid]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  const eventMap = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);
  const selected = eventId ? eventMap.get(eventId) || null : null;

  /** Door staff: the events an admin gave this login (null while loading). */
  const [staffEvents, setStaffEvents] = useState<string[] | null>(isStaff ? null : []);
  useEffect(() => {
    if (!isStaff) return;
    return watchStaffEvents(user.uid, setStaffEvents);
  }, [isStaff, user.uid]);

  // Door staff always check one of their own events: the only one, or the
  // one they choose. An event taken away from them mid-shift is dropped.
  useEffect(() => {
    if (!isStaff || !staffEvents) return;
    if (eventId && staffEvents.includes(eventId)) return;
    const next = staffEvents.length === 1 ? staffEvents[0] : '';
    if (next !== eventId) {
      setEventId(next);
      save('jazba-scan-event', next);
    }
  }, [isStaff, staffEvents, eventId]);

  /** Events this phone may pick: all for an admin, the login's own for door staff. */
  const pickable = useMemo(
    () =>
      isStaff
        ? (staffEvents || []).map((id) => eventMap.get(id) || ({ id, title: 'Event (details loading…)' } as unknown as EventItem))
        : events,
    [isStaff, staffEvents, eventMap, events],
  );
  /** Door staff can scan once one of their events is chosen. */
  const ready = !isStaff || (!!staffEvents && !!eventId && staffEvents.includes(eventId));

  useEffect(() => {
    setStats(null);
    if (!eventId) return;
    return watchEventCheckIns(eventId, selected, setStats, () => setStats(null));
  }, [eventId, selected]);

  // The camera calls back with whatever it sees; read the latest state here.
  const latest = useRef({ eventMap, eventId, staffEvents });
  latest.current = { eventMap, eventId, staffEvents };

  // Door sales: offered only when the server says this login may sell for
  // this event (the organiser's permission, set by the Jazba team).
  useEffect(() => {
    if (!ready || !eventId) return;
    let live = true;
    doorSetup(eventId)
      .then((setup) => {
        if (live) setDoor({ eventId, setup });
      })
      .catch((err) => console.warn('Door sales unavailable:', err?.message || err));
    return () => {
      live = false;
    };
  }, [ready, eventId, doorReload]);
  const doorInfo = door && door.eventId === eventId ? door.setup : null;
  const canSell = !!doorInfo?.canSell && doorInfo.tiers.length > 0;

  const pushRecent = (r: Omit<RecentScan, 'key' | 'at'>) =>
    setRecent((list) => [{ ...r, key: `${Date.now()}-${Math.random()}`, at: Date.now() }, ...list].slice(0, 25));

  const showView = (v: ScanView) => {
    setView(v);
    // One person: ready to go. More: staff must say how many are here now,
    // so a group isn't used up by mistake when only some of it has come.
    setAdmitCount(v.peopleLeft === 1 ? 1 : 0);
    setConfirmUnpaid(false);
    setAdmitError('');
    const sound = TONE[v.verdict].sound;
    if (sound) feedback(sound);
    if (!CAN_ADMIT.includes(v.verdict)) {
      pushRecent({ code: v.code, name: v.holder.name, verdict: v.verdict, detail: TONE[v.verdict].title });
    }
  };

  const handleCode = useCallback(async (raw: string, typed = false) => {
    const code = cleanCode(raw);
    if (!code || busy.current) return;
    // Right after a result closes, the same QR is usually still in view.
    if (!typed && code === lastScan.current.code && Date.now() - lastScan.current.at < 4000) return;
    busy.current = true;
    lastScan.current = { code, at: Date.now() };
    setLooking(code);
    let v: ScanView;
    try {
      // Door staff only search their own events (the database allows no more).
      const found = await lookupCode(code, isStaff ? latest.current.staffEvents || [] : undefined);
      let events = await (eventsLoad.current || loadEvents());
      const ticketEvent = found?.booking?.eventId || found?.passes[0]?.eventId || '';
      // Not in the list (it failed to load, or is out of date): load it again.
      if (ticketEvent && !events.has(ticketEvent)) events = await loadEvents();
      v = await buildView(code, found, events, latest.current.eventId, isStaff);
    } catch (err) {
      console.error('Ticket lookup failed:', err);
      v = errorView(code, err);
    }
    setLooking('');
    showView(v);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A handheld scanner only reads when its trigger is pulled, so a repeat is deliberate.
  const handleTriggered = useCallback((code: string) => handleCode(code, true), [handleCode]);
  useScannerKeyboard(handleTriggered, ready && !view && !admitted && !pickerOpen && !searchOpen && !saleOpen);

  const closeView = () => {
    setView(null);
    busy.current = false;
    lastScan.current.at = Date.now();
  };

  const closeAdmitted = useCallback(() => {
    setAdmitted(null);
    busy.current = false;
    lastScan.current.at = Date.now();
  }, []);

  useEffect(() => {
    if (!admitted) return;
    const t = setTimeout(closeAdmitted, 2800);
    return () => clearTimeout(t);
  }, [admitted, closeAdmitted]);

  const maxAdmit = view ? view.peopleLeft : 0;

  const admit = async () => {
    if (!view || admitting || !CAN_ADMIT.includes(view.verdict)) return;
    if (view.verdict === 'unpaid' && !confirmUnpaid) {
      setConfirmUnpaid(true);
      return;
    }
    const people = Math.min(admitCount, maxAdmit);
    if (people < 1) return;
    setAdmitting(true);
    setAdmitError('');
    try {
      if (view.noPasses && view.booking) await checkInWithoutPasses(view.booking, view.perTicket, people, staff);
      else await checkInPeople(view.open.map((p) => p.id!), view.perTicket, people, staff);
      const left = maxAdmit - people;
      feedback('ok');
      setPhoneCount((c) => c + people);
      pushRecent({
        code: view.code,
        name: view.holder.name,
        verdict: 'admitted',
        detail: `${people} ${people === 1 ? 'person' : 'people'} in${left ? `, ${left} still to come` : ''} · ${view.tier}`,
      });
      setView(null);
      setAdmitted({ name: view.holder.name, people, left, tier: view.tier });
    } catch (err) {
      if (err instanceof CheckInConflict) {
        // Someone checked it in meanwhile: show the ticket as it is now.
        const fresh = await lookupCode(view.code, isStaff ? staffEvents || [] : undefined)
          .then((found) => buildView(view.code, found, eventMap, eventId, isStaff))
          .catch(() => null);
        if (fresh) showView({ ...fresh, reason: fresh.verdict === 'used' ? fresh.reason : `${err.message} ${fresh.reason}` });
        else {
          feedback('bad');
          setAdmitError(err.message);
        }
      } else if ((err as { code?: string } | undefined)?.code === 'permission-denied') {
        // The database refused it: unpaid/cancelled meanwhile, or the login was suspended.
        console.error('Check-in refused:', err);
        feedback('bad');
        setAdmitError('This check-in was refused. The order may be unpaid or cancelled, or this login was suspended. Ask an admin.');
      } else {
        console.error('Check-in failed:', err);
        feedback('bad');
        setAdmitError(
          navigator.onLine ? 'The check-in wasn’t saved. Tap the button to try again.' : 'No internet connection. Connect, then tap the button again.',
        );
      }
    } finally {
      setAdmitting(false);
    }
  };

  /** Take back a pass's latest check-in (someone let in by mistake). */
  const undo = async (passId: string) => {
    if (!view || undoing || admitting) return;
    const pass = view.passes.find((p) => p.id === passId);
    if (!pass) return;
    const list = Array.isArray(pass.checkIns) ? pass.checkIns : [];
    const inside = passPeople(pass, view.perTicket).inside;
    const people = Math.max(1, Math.min(inside, Number(list[list.length - 1]?.people) || inside));
    const ok = window.confirm(
      `Undo the check-in of ${people} ${people === 1 ? 'person' : 'people'} on ticket ${pass.ticketNumber}?\n\nThe ticket can then be scanned again. This is recorded in the activity log.`,
    );
    if (!ok) return;
    setUndoing(passId);
    setAdmitError('');
    try {
      await undoCheckIn(passId);
    } catch (err) {
      feedback('bad');
      setAdmitError(err instanceof Error ? err.message : 'Couldn’t undo the check-in. Try again.');
      setUndoing('');
      return;
    }
    feedback('ok');
    pushRecent({ code: view.code, name: view.holder.name, verdict: 'undone', detail: `Check-in undone · ${people} ${people === 1 ? 'person' : 'people'}` });
    try {
      const found = await lookupCode(view.code, isStaff ? latest.current.staffEvents || [] : undefined);
      const fresh = await buildView(view.code, found, latest.current.eventMap, latest.current.eventId, isStaff);
      setView(fresh);
      setAdmitCount(fresh.peopleLeft === 1 ? 1 : 0);
      setConfirmUnpaid(false);
    } catch {
      setAdmitError('The check-in was undone. Scan the ticket again to see it as it is now.');
    } finally {
      setUndoing('');
    }
  };

  /** A guest found by name: open their order as if it had been scanned. */
  const pickGuest = (orderId: string) => {
    setSearchOpen(false);
    handleCode(orderId, true);
  };

  const doorSold = (r: DoorSaleResult, name: string) => {
    setDoorReload((n) => n + 1);
    if (r.admitted) setPhoneCount((c) => c + r.admitted);
    pushRecent({
      code: r.orderId,
      name: name || 'Door sale',
      verdict: 'sold',
      detail: `Sold ${r.quantity} × ${r.tierName} · ${r.amountText} ${r.method}${r.admitted ? ` · ${r.admitted} in` : ''}`,
    });
  };

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const code = manual.trim();
    if (!code) return;
    (document.activeElement as HTMLElement | null)?.blur();
    setManual('');
    handleCode(code, true);
  };

  const chooseEvent = (id: string) => {
    setEventId(id);
    save('jazba-scan-event', id);
    setPickerOpen(false);
  };

  const toggleSound = () => {
    setSoundOn(!sound);
    setSound(!sound);
  };

  const logOut = () => {
    if (window.confirm('Sign out of Jazba Scan?')) signOut(auth);
  };

  const pct = stats && stats.total ? Math.round((stats.inside / stats.total) * 100) : 0;

  return (
    <div className="min-h-[100dvh] bg-black text-white" style={SAFE_TOP}>
      <div className="max-w-md mx-auto pb-10">
        <header className="flex items-center gap-3 px-4 py-3">
          <img src={brandMark} alt="" className="w-8 h-8 object-contain" />
          <div className="flex-1 min-w-0">
            <p className="font-display font-extrabold leading-none">Jazba Scan</p>
            <p className="text-[11px] text-white/50 truncate mt-1">
              {staff} · {role === 'organizer' ? 'Organiser' : isStaff ? 'Door staff' : 'Admin'} · <span className="text-[#ffed00]/80">{SCAN_VERSION}</span>
            </p>
          </div>
          <button type="button" onClick={toggleSound} aria-label={sound ? 'Turn sound off' : 'Turn sound on'} className="w-10 h-10 flex items-center justify-center text-white/70 cursor-pointer">
            {sound ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
          </button>
          <button type="button" onClick={logOut} aria-label="Sign out" className="w-10 h-10 flex items-center justify-center text-white/70 cursor-pointer">
            <LogOut className="w-5 h-5" />
          </button>
        </header>

        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          className="mx-4 mb-3 w-[calc(100%-2rem)] flex items-center gap-3 bg-[#141414] border border-white/10 px-3 py-3 text-left cursor-pointer"
        >
          <CalendarDays className="w-5 h-5 text-[#ffed00] shrink-0" />
          <div className="flex-1 min-w-0">
            <p className={`${overline} text-white/45`}>Checking tickets for</p>
            <p className="font-bold truncate mt-0.5">
              {selected ? selected.title : eventId ? 'Loading event…' : isStaff ? 'Choose your event' : 'All events'}
            </p>
            {selected && <p className="text-xs text-white/55 truncate">{[eventWhen(selected, null), eventVenue(selected as any, null)].filter(Boolean).join(' · ')}</p>}
          </div>
          <ChevronDown className="w-5 h-5 text-white/50 shrink-0" />
        </button>

        {eventId && (
          <div className="mx-4 mb-3">
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="text-white/70">
                {stats ? (
                  <>
                    <b className="text-white text-sm">{stats.inside}</b> of {stats.total} people checked in
                  </>
                ) : (
                  'Counting people…'
                )}
              </span>
              <span className="text-white/45">This phone: {phoneCount}</span>
            </div>
            <div className="h-1.5 bg-white/10 mt-2">
              <div className="h-full bg-[#ffed00] transition-all" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}

        {!ready ? (
          <StaffEventGate staffEvents={staffEvents} events={pickable} onChoose={chooseEvent} organizer={role === 'organizer'} />
        ) : (
          <>
        <div className="px-4">
          <QrCamera paused={!!view || !!looking || !!admitted || pickerOpen || searchOpen || saleOpen} onCode={handleCode} />
        </div>
        <p className="text-center text-sm text-white/60 mt-3 px-6">Point the camera at the QR code on the ticket.</p>

        <form onSubmit={submitManual} className="mx-4 mt-4 flex">
          <input
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder="Or type the order number"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            className="flex-1 min-w-0 bg-[#161616] border border-white/15 border-r-0 px-3 py-3 text-base text-white placeholder-white/35 outline-none focus:border-[#ffed00]"
          />
          <button type="submit" className="bg-[#ffed00] text-black font-bold px-5 cursor-pointer">
            Check
          </button>
        </form>

        {(eventId || canSell) && (
          <div className={`mx-4 mt-3 grid gap-2 ${eventId && canSell ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {eventId && (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                className="flex items-center justify-center gap-2 border border-white/20 py-3 font-bold text-sm cursor-pointer hover:border-[#ffed00]"
              >
                <Search className="w-4 h-4 text-[#ffed00]" /> Find a guest
              </button>
            )}
            {canSell && (
              <button
                type="button"
                onClick={() => setSaleOpen(true)}
                className="flex items-center justify-center gap-2 border border-white/20 py-3 font-bold text-sm cursor-pointer hover:border-[#ffed00]"
              >
                <TicketPlus className="w-4 h-4 text-[#ffed00]" /> Sell at the door
              </button>
            )}
          </div>
        )}
          </>
        )}

        <div className="mx-4 mt-4">
          <InstallTip />
        </div>

        {recent.length > 0 && (
          <section className="mx-4 mt-6">
            <p className={`${overline} text-white/45 mb-2`}>Scanned on this phone</p>
            <ul className="divide-y divide-white/10 border-y border-white/10">
              {recent.map((r) => {
                const ok = r.verdict === 'admitted' || r.verdict === 'sold';
                const undone = r.verdict === 'undone';
                return (
                  <li key={r.key} className="flex items-center gap-3 py-3">
                    <span className={`w-8 h-8 shrink-0 flex items-center justify-center ${ok ? 'bg-[#15803d]' : undone ? 'bg-[#f59e0b] text-black' : 'bg-[#dc2626]'}`}>
                      {r.verdict === 'sold' ? (
                        <TicketPlus className="w-4 h-4" />
                      ) : ok ? (
                        <Check className="w-4 h-4" />
                      ) : undone ? (
                        <Undo2 className="w-4 h-4" />
                      ) : (
                        <X className="w-4 h-4" />
                      )}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-sm truncate">{r.name || r.code}</p>
                      <p className="text-xs text-white/55 truncate">
                        {r.detail} · {r.code}
                      </p>
                    </div>
                    <span className="text-[11px] text-white/40 shrink-0">
                      {new Date(r.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      {looking && (
        <div className="fixed inset-0 z-30 bg-black/75 flex flex-col items-center justify-center gap-3">
          <Loader2 className="w-9 h-9 text-[#ffed00] animate-spin" />
          <p className="font-bold">Checking {looking}…</p>
        </div>
      )}

      {view && (
        <ResultSheet
          view={view}
          admitCount={admitCount}
          maxAdmit={maxAdmit}
          setAdmitCount={setAdmitCount}
          confirmUnpaid={confirmUnpaid}
          admitting={admitting}
          admitError={admitError}
          onAdmit={admit}
          onClose={closeView}
          staffLogin={role === 'staff'}
          undoing={undoing}
          onUndo={undo}
        />
      )}

      {searchOpen && (
        <GuestSearch stats={stats} event={selected} title={selected?.title || ''} onPick={pickGuest} onClose={() => setSearchOpen(false)} />
      )}

      {saleOpen && canSell && doorInfo && (
        <DoorSaleSheet eventId={eventId} title={selected?.title || ''} setup={doorInfo} onSold={doorSold} onClose={() => setSaleOpen(false)} />
      )}

      {admitted && <AdmittedScreen {...admitted} onClose={closeAdmitted} />}

      {pickerOpen && <EventPicker events={pickable} allowAll={!isStaff} selectedId={eventId} onChoose={chooseEvent} onClose={() => setPickerOpen(false)} />}
    </div>
  );
}

// ── Checked in ────────────────────────────────────────────────────────────

/** Full-screen green confirmation; closes itself after a moment. */
function AdmittedScreen({ name, people, left, tier, onClose }: { name: string; people: number; left: number; tier: string; onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-[#15803d] text-white flex flex-col items-center justify-center text-center px-8 cursor-pointer"
    >
      <CircleCheck className="w-24 h-24" strokeWidth={1.75} />
      <p className="font-display font-extrabold text-4xl mt-5">Checked in</p>
      <p className="text-2xl font-bold mt-4">{name}</p>
      <p className="mt-2 text-white/85">
        {people} {people === 1 ? 'person' : 'people'} · {tier}
      </p>
      {left > 0 && (
        <p className="mt-4 bg-white/15 px-4 py-2 font-bold">
          {left} more can still come in on this ticket
        </p>
      )}
      <p className="mt-12 text-sm text-white/70">Tap to scan the next ticket</p>
      <span className="scan-countdown absolute left-0 bottom-0 h-2 bg-white/60" />
    </button>
  );
}

// ── Result sheet ──────────────────────────────────────────────────────────

function ResultSheet({
  view,
  admitCount,
  maxAdmit,
  setAdmitCount,
  confirmUnpaid,
  admitting,
  admitError,
  onAdmit,
  onClose,
  staffLogin,
  undoing,
  onUndo,
}: {
  view: ScanView;
  admitCount: number;
  maxAdmit: number;
  setAdmitCount: (n: number) => void;
  confirmUnpaid: boolean;
  admitting: boolean;
  admitError: string;
  onAdmit: () => void;
  onClose: () => void;
  /** A door staff login: may undo only recent check-ins. */
  staffLogin: boolean;
  /** Pass id being undone, or ''. */
  undoing: string;
  onUndo: (passId: string) => void;
}) {
  const tone = TONE[view.verdict];
  const Icon = tone.icon;
  const b = view.booking;
  const canAdmit = CAN_ADMIT.includes(view.verdict);
  /** People chosen to come in now; 0 = not chosen yet. */
  const n = Math.max(0, Math.min(admitCount, maxAdmit));
  const totalTickets = view.noPasses ? Math.max(1, Number(b?.quantity) || 1) : view.passes.length;

  return (
    <div className="fixed inset-0 z-40 bg-white text-black flex flex-col">
      <div className={`${tone.band} px-5 pb-5`} style={{ paddingTop: 'calc(env(safe-area-inset-top) + 18px)' }}>
        <div className="max-w-md mx-auto flex items-start gap-3">
          <Icon className="w-10 h-10 shrink-0" />
          <div className="min-w-0">
            <p className="font-display font-extrabold text-[28px] uppercase leading-none">{tone.title}</p>
            <p className="text-sm font-medium mt-2 leading-snug opacity-95">{view.reason}</p>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-md mx-auto px-5 py-5">
          {view.verdict === 'not-found' || view.verdict === 'error' ? (
            <div className="text-sm text-[#555] leading-relaxed">
              <p>
                Code read: <b className="text-black break-all">{view.code}</b>
              </p>
              <p className="mt-3">
                {view.verdict === 'not-found'
                  ? 'Ask the guest for the email with their ticket and check the order number, or type it in by hand.'
                  : view.reason.startsWith('No internet')
                    ? 'Connect to Wi-Fi or mobile data, then scan again.'
                    : 'If this keeps happening, sign out and sign in again.'}
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className={`${overline} text-[#8a8a8a]`}>Ticket holder</p>
                  <p className="font-display font-extrabold text-2xl leading-tight mt-1 break-words">{view.holder.name}</p>
                  {(view.holder.email || view.holder.phone) && (
                    <p className="text-sm text-[#666] mt-1 break-all">{[view.holder.email, view.holder.phone].filter(Boolean).join(' · ')}</p>
                  )}
                </div>
                <div className="bg-black text-white px-3 py-2 text-center shrink-0">
                  <p className={`${overline} text-white/60`}>{canAdmit && view.peopleIn > 0 ? 'Left' : 'Admits'}</p>
                  <p className="font-display font-extrabold text-3xl leading-none text-[#ffed00] mt-1">
                    {canAdmit ? maxAdmit : view.peopleTotal}
                  </p>
                </div>
              </div>

              <dl className="mt-5 border-t-2 border-black divide-y divide-[#eee]">
                <Row label="Package" value={`${view.tier} × ${totalTickets}`} strong />
                {view.perTicket > 1 && <Row label="People" value={`${view.perTicket} per ticket`} />}
                {view.seat && <Row label="Seat" value={view.seat} strong />}
                <Row label="Event" value={view.event.title} strong />
                {view.event.when && <Row label="Date" value={view.event.when} />}
                {view.event.venue && <Row label="Venue" value={view.event.venue} />}
                <Row label="Order" value={b?.orderId || b?.bookingNumber || b?.id || view.code} />
                {view.payment && <Row label="Payment" value={view.payment} />}
                {b?.note && <Row label="Note" value={b.note} />}
              </dl>

              {view.passes.length > 0 && (
                <div className="mt-5">
                  <p className={`${overline} text-[#8a8a8a] mb-2`}>Tickets on this order</p>
                  <ul className="border border-[#e4e4e4] divide-y divide-[#eee]">
                    {view.passes.map((p) => {
                      const c = passPeople(p, view.perTicket);
                      const history = c.total > 1 && Array.isArray(p.checkIns) ? p.checkIns : [];
                      const lastAt = Date.parse(lastCheckInAt(p));
                      const canUndo =
                        !!p.id &&
                        p.status !== 'cancelled' &&
                        c.inside > 0 &&
                        (!staffLogin || (Number.isFinite(lastAt) && Date.now() - lastAt <= STAFF_UNDO_WINDOW_MS));
                      return (
                        <li key={p.id} className="px-3 py-2.5 text-sm">
                          <div className="flex items-center gap-3">
                            <span className="font-bold flex-1 min-w-0 truncate">{p.ticketNumber}</span>
                            {p.status === 'cancelled' ? (
                              <span className="text-xs text-[#b91c1c] font-bold">Cancelled</span>
                            ) : c.left === 0 ? (
                              <span className="text-xs text-[#b91c1c] font-bold text-right">
                                {c.total > 1 ? `All ${c.total} in` : 'In'} {whenLabel(p.scannedAt)}
                              </span>
                            ) : c.inside > 0 ? (
                              <span className="text-xs text-[#a16207] font-bold text-right">
                                {c.inside} of {c.total} in · {c.left} to come
                              </span>
                            ) : (
                              <span className="text-xs text-[#15803d] font-bold">{c.total > 1 ? `Not used · admits ${c.total}` : 'Not used'}</span>
                            )}
                          </div>
                          {history.length > 0 && (
                            <ul className="mt-1 text-[11px] text-[#666] space-y-0.5">
                              {history.map((h, i) => (
                                <li key={i}>
                                  {h.people} in {whenLabel(h.at)}
                                  {h.by ? ` · ${h.by}` : ''}
                                </li>
                              ))}
                            </ul>
                          )}
                          {canUndo && (
                            <button
                              type="button"
                              onClick={() => onUndo(p.id!)}
                              disabled={!!undoing || admitting}
                              className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-bold text-[#a16207] underline underline-offset-2 cursor-pointer disabled:opacity-50"
                            >
                              {undoing === p.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />}
                              Undo {c.total > 1 && history.length > 1 ? 'last check-in' : 'check-in'}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <div className="border-t border-[#e4e4e4] bg-white px-5 pt-3" style={SAFE_BOTTOM}>
        <div className="max-w-md mx-auto">
          {canAdmit && maxAdmit > 1 && (
            <div className="mb-3">
              <p className="text-sm font-bold leading-tight">
                How many people are coming in now?
                <span className="block text-xs text-[#666] font-medium">
                  {maxAdmit} can still come in on this ticket. Others can come later.
                </span>
              </p>
              {maxAdmit <= 8 ? (
                <div className="grid grid-cols-4 gap-2 mt-2.5">
                  {Array.from({ length: maxAdmit }, (_, i) => i + 1).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={n === k}
                      onClick={() => setAdmitCount(k)}
                      className={`h-12 border-2 border-black font-display font-extrabold text-xl cursor-pointer ${n === k ? 'bg-black text-[#ffed00]' : 'bg-white text-black'}`}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-2 mt-2.5">
                  <button type="button" aria-label="One fewer" onClick={() => setAdmitCount(Math.max(1, n - 1))} disabled={n <= 1} className="w-12 h-12 border-2 border-black flex items-center justify-center cursor-pointer disabled:opacity-30">
                    <Minus className="w-5 h-5" />
                  </button>
                  <span className="w-14 text-center font-display font-extrabold text-2xl">{n || '–'}</span>
                  <button type="button" aria-label="One more" onClick={() => setAdmitCount(Math.min(maxAdmit, n + 1))} disabled={n >= maxAdmit} className="w-12 h-12 border-2 border-black flex items-center justify-center cursor-pointer disabled:opacity-30">
                    <Plus className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    aria-pressed={n === maxAdmit}
                    onClick={() => setAdmitCount(maxAdmit)}
                    className={`flex-1 h-12 border-2 border-black font-bold cursor-pointer ${n === maxAdmit ? 'bg-black text-[#ffed00]' : 'bg-white text-black'}`}
                  >
                    All {maxAdmit}
                  </button>
                </div>
              )}
            </div>
          )}
          {admitError && <p className="text-sm font-bold text-[#b91c1c] mb-3">{admitError}</p>}
          {canAdmit && (
            <button
              type="button"
              onClick={onAdmit}
              disabled={admitting || n === 0}
              className={`w-full flex items-center justify-center gap-2 font-extrabold text-lg py-4 cursor-pointer disabled:cursor-default ${n === 0 ? 'bg-[#e4e4e4] text-[#555]' : confirmUnpaid ? 'bg-[#f59e0b] text-black' : 'bg-[#ffed00] text-black'} ${admitting ? 'opacity-60' : ''}`}
            >
              {admitting ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" strokeWidth={3} />}
              {n === 0
                ? 'Choose how many people'
                : confirmUnpaid
                  ? 'Tap again to admit without payment'
                  : `Check in · admit ${n} ${n === 1 ? 'person' : 'people'}`}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className={`w-full font-bold py-3.5 mt-2 cursor-pointer ${canAdmit ? 'text-black' : 'bg-black text-white text-lg py-4'}`}
          >
            {canAdmit ? 'Cancel' : 'Scan next ticket'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Close a full-screen sheet with the Escape key (keyboards, handheld scanners). */
function useEscape(onClose: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, enabled]);
}

function SheetHeader({ title, sub, onClose }: { title: string; sub: string; onClose: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="font-display font-extrabold text-lg leading-tight">{title}</p>
        {sub && <p className="text-xs text-[#666] truncate">{sub}</p>}
      </div>
      <button type="button" onClick={onClose} aria-label="Close" className="p-2 -m-2 cursor-pointer">
        <X className="w-5 h-5" />
      </button>
    </div>
  );
}

// ── Find a guest ──────────────────────────────────────────────────────────

/** The event's guest list, searched on the phone: for a guest whose ticket
 *  won't scan (flat battery, no email). Tapping one opens their order. */
function GuestSearch({
  stats,
  event,
  title,
  onPick,
  onClose,
}: {
  stats: EventCheckIns | null;
  event: EventItem | null;
  title: string;
  onPick: (orderId: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  useEscape(onClose);
  const results = useMemo(() => (stats ? findGuests(text, stats.orders, stats.passes, event) : []), [text, stats, event]);
  const typed = text.trim().replace(/\s+/g, '').length >= 2;
  const noList = !!stats && stats.orders.length === 0 && stats.passes.length > 0;

  return (
    <div className="fixed inset-0 z-40 bg-white text-black flex flex-col">
      <div className="border-b border-[#e4e4e4] px-4 pb-3" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)' }}>
        <div className="max-w-md mx-auto">
          <SheetHeader title="Find a guest" sub={title} onClose={onClose} />
          <label className="mt-3 flex items-center gap-2 border-2 border-black px-3 focus-within:border-[#a16207]">
            <Search className="w-4 h-4 text-[#666] shrink-0" />
            <input
              autoFocus
              type="search"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Name, email, phone or order number"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="search"
              aria-label="Search the guest list"
              className="flex-1 min-w-0 py-3 text-base outline-none bg-transparent"
            />
          </label>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto" style={SAFE_BOTTOM}>
        <div className="max-w-md mx-auto">
          {!stats ? (
            <p className="px-4 py-6 text-sm text-[#666] flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading the guest list…
            </p>
          ) : noList ? (
            <p className="px-4 py-6 text-sm text-[#666] leading-relaxed">
              The guest list couldn’t be loaded on this login. Close this and type the order number from the guest’s email instead.
            </p>
          ) : !typed ? (
            <p className="px-4 py-6 text-sm text-[#666] leading-relaxed">
              Type at least two letters of the guest’s name, email or phone number, or part of the order number.
            </p>
          ) : results.length === 0 ? (
            <p className="px-4 py-6 text-sm text-[#666] leading-relaxed">
              No order for this event matches “{text.trim()}”. Check the spelling, or try their email or phone number.
            </p>
          ) : (
            <>
              <ul className="divide-y divide-[#eee]">
                {results.map((g) => {
                  const b = g.booking;
                  const tier = b.tierName || tierDisplayName(b.tier || b.ticketType || 'general', event || undefined);
                  const status = g.cancelled
                    ? { text: 'Cancelled', cls: 'text-[#b91c1c]' }
                    : !g.paid
                      ? { text: 'Not paid', cls: 'text-[#a16207]' }
                      : g.total > 0 && g.inside >= g.total
                        ? { text: g.total > 1 ? `All ${g.total} in` : 'In', cls: 'text-[#666]' }
                        : g.inside > 0
                          ? { text: `${g.inside} of ${g.total} in`, cls: 'text-[#a16207]' }
                          : { text: g.total > 1 ? `Admits ${g.total}` : 'Not in yet', cls: 'text-[#15803d]' };
                  return (
                    <li key={g.passId || b.id}>
                      <button
                        type="button"
                        onClick={() => onPick(g.passId || b.id!)}
                        className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-[#f7f7f7] cursor-pointer"
                      >
                        <div className="flex-1 min-w-0">
                          <p className="font-bold truncate">{g.name}</p>
                          <p className="text-xs text-[#666] truncate">
                            {Math.max(1, Number(b.quantity) || 1)} × {tier} · {b.orderId || b.bookingNumber || b.id}
                          </p>
                          {(b.billingEmail || b.billingPhone) && (
                            <p className="text-xs text-[#8a8a8a] truncate">{[b.billingEmail, b.billingPhone].filter(Boolean).join(' · ')}</p>
                          )}
                        </div>
                        <span className={`text-xs font-bold shrink-0 text-right ${status.cls}`}>{status.text}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {results.length >= 40 && <p className="px-4 py-3 text-xs text-[#666]">Showing the first 40. Type more to narrow it down.</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Sell at the door ──────────────────────────────────────────────────────

const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Record a ticket sold at the door for cash or card. The money stays with
 *  whoever took it; the order and its tickets are made on the server and
 *  kept in the activity log. */
function DoorSaleSheet({
  eventId,
  title,
  setup,
  onSold,
  onClose,
}: {
  eventId: string;
  title: string;
  setup: DoorSetup;
  onSold: (r: DoorSaleResult, name: string) => void;
  onClose: () => void;
}) {
  const firstOpen = setup.tiers.find((t) => t.left === null || t.left > 0) || setup.tiers[0];
  const [tierId, setTierId] = useState(firstOpen?.id || '');
  const [qty, setQty] = useState(1);
  const [method, setMethod] = useState<'' | 'cash' | 'card'>('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [admitNow, setAdmitNow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<DoorSaleResult | null>(null);
  /** One key per sale: kept on a retry, new for the next sale. */
  const [saleKey, setSaleKey] = useState(newSaleKey);
  useEscape(onClose, !busy);

  const tier = setup.tiers.find((t) => t.id === tierId) || null;
  const maxQty = tier ? Math.max(0, Math.min(20, tier.left ?? 20)) : 0;
  // After a sale the counts reload: keep the quantity within what's left.
  useEffect(() => {
    if (maxQty > 0 && qty > maxQty) setQty(maxQty);
  }, [maxQty, qty]);
  const unit = tier?.price || 0;
  const total = setup.currency === 'PKR' ? Math.round(unit * qty) : Math.round(unit * qty * 100) / 100;
  const people = (tier?.groupSize || 1) * qty;
  const emailOk = !email.trim() || EMAIL_OK.test(email.trim());
  const canSubmit = !!tier && maxQty > 0 && qty >= 1 && qty <= maxQty && !!method && emailOk && !busy;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !tier || !method) return;
    (document.activeElement as HTMLElement | null)?.blur();
    setBusy(true);
    setError('');
    try {
      const r = await doorSale({
        eventId,
        tier: tier.id,
        quantity: qty,
        method,
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim(),
        admitNow,
        saleKey,
      });
      feedback('ok');
      setDone(r);
      onSold(r, name.trim());
    } catch (err) {
      feedback('bad');
      setError(err instanceof Error ? err.message : 'The sale wasn’t recorded. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const another = () => {
    setDone(null);
    setSaleKey(newSaleKey());
    setQty(1);
    setMethod('');
    setName('');
    setEmail('');
    setPhone('');
    setAdmitNow(true);
    setError('');
  };

  if (done) {
    return (
      <div className="fixed inset-0 z-40 bg-[#15803d] text-white flex flex-col items-center justify-center text-center px-8" style={SAFE_BOTTOM}>
        <CircleCheck className="w-20 h-20" strokeWidth={1.75} />
        <p className="font-display font-extrabold text-3xl mt-4">Sale recorded</p>
        <p className="text-lg font-bold mt-3">
          {done.quantity} × {done.tierName} · {done.amountText} {done.method === 'card' ? 'by card' : 'in cash'}
        </p>
        <p className="mt-2 text-white/85">
          Order <b className="text-white">{done.orderId}</b>
        </p>
        <p className="mt-4 bg-white/15 px-4 py-2 font-bold">
          {done.admitted
            ? `${done.admitted} ${done.admitted === 1 ? 'person' : 'people'} checked in`
            : 'Not checked in yet: scan their ticket or search the order number at the door'}
        </p>
        {done.emailed ? (
          <p className="mt-3 text-sm text-white/85">The ticket was emailed to the guest.</p>
        ) : email.trim() ? (
          <p className="mt-3 text-sm text-white/85">The ticket email couldn’t be sent. Give the guest the order number.</p>
        ) : null}
        <div className="mt-10 w-full max-w-xs space-y-2">
          <button type="button" onClick={another} className="w-full bg-white text-black font-extrabold py-4 cursor-pointer">
            Sell another
          </button>
          <button type="button" onClick={onClose} className="w-full border-2 border-white font-bold py-3.5 cursor-pointer">
            Back to scanning
          </button>
        </div>
      </div>
    );
  }

  const input = 'w-full border border-[#d4d4d4] px-3 py-3 text-base outline-none focus:border-black';
  return (
    <form onSubmit={submit} className="fixed inset-0 z-40 bg-white text-black flex flex-col">
      <div className="border-b border-[#e4e4e4] px-4 pb-3" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)' }}>
        <div className="max-w-md mx-auto">
          <SheetHeader title="Sell at the door" sub={title} onClose={onClose} />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-md mx-auto px-4 py-4 space-y-5">
          <fieldset>
            <legend className={`${overline} text-[#8a8a8a] mb-2`}>Ticket</legend>
            <div className="space-y-2">
              {setup.tiers.map((t) => {
                const soldOut = t.left !== null && t.left <= 0;
                const on = t.id === tierId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    disabled={soldOut}
                    aria-pressed={on}
                    onClick={() => setTierId(t.id)}
                    className={`w-full flex items-center gap-3 border-2 px-3 py-3 text-left cursor-pointer disabled:cursor-default disabled:opacity-45 ${on ? 'border-black bg-[#fffbd1]' : 'border-[#e4e4e4]'}`}
                  >
                    <div className="flex-1 min-w-0">
                      <p className="font-bold truncate">{t.name}</p>
                      <p className="text-xs text-[#666]">
                        {t.groupSize > 1 ? `Admits ${t.groupSize} · ` : ''}
                        {soldOut ? 'Sold out' : t.left === null ? 'Available' : `${t.left} left`}
                      </p>
                    </div>
                    <span className="font-display font-extrabold text-lg shrink-0">{money(t.price, setup.currency)}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="flex items-center gap-3">
            <p className="flex-1 font-bold">How many?</p>
            <button
              type="button"
              aria-label="One fewer"
              onClick={() => setQty(Math.max(1, qty - 1))}
              disabled={qty <= 1}
              className="w-12 h-12 border-2 border-black flex items-center justify-center cursor-pointer disabled:opacity-30"
            >
              <Minus className="w-5 h-5" />
            </button>
            <span className="w-10 text-center font-display font-extrabold text-2xl" aria-live="polite">
              {qty}
            </span>
            <button
              type="button"
              aria-label="One more"
              onClick={() => setQty(Math.min(maxQty, qty + 1))}
              disabled={qty >= maxQty}
              className="w-12 h-12 border-2 border-black flex items-center justify-center cursor-pointer disabled:opacity-30"
            >
              <Plus className="w-5 h-5" />
            </button>
          </div>

          <fieldset>
            <legend className={`${overline} text-[#8a8a8a] mb-2`}>Paid by</legend>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['cash', 'Cash', Banknote],
                  ['card', 'Card', CreditCard],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={method === id}
                  onClick={() => setMethod(id)}
                  className={`h-14 border-2 border-black flex items-center justify-center gap-2 font-bold cursor-pointer ${method === id ? 'bg-black text-[#ffed00]' : 'bg-white text-black'}`}
                >
                  <Icon className="w-5 h-5" /> {label}
                </button>
              ))}
            </div>
            <p className="text-xs text-[#666] mt-2">Take the payment first. Card means your own card machine: Jazba doesn’t charge the card.</p>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className={`${overline} text-[#8a8a8a] mb-2`}>Guest (optional)</legend>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" autoComplete="off" maxLength={120} className={input} />
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email, to send them the ticket"
              autoComplete="off"
              autoCapitalize="none"
              maxLength={200}
              className={`${input} ${emailOk ? '' : 'border-[#b91c1c]'}`}
            />
            {!emailOk && <p className="text-xs font-bold text-[#b91c1c]">That email address doesn’t look right.</p>}
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" autoComplete="off" maxLength={40} className={input} />
          </fieldset>

          <label className="flex items-start gap-3 cursor-pointer">
            <input type="checkbox" checked={admitNow} onChange={(e) => setAdmitNow(e.target.checked)} className="w-5 h-5 mt-0.5 accent-black" />
            <span>
              <span className="font-bold">Check them in now</span>
              <span className="block text-xs text-[#666]">
                {admitNow ? `${people} ${people === 1 ? 'person' : 'people'} counted as in.` : 'Leave unticked if they’re coming in later: scan their ticket then.'}
              </span>
            </span>
          </label>
        </div>
      </div>

      <div className="border-t border-[#e4e4e4] bg-white px-4 pt-3" style={SAFE_BOTTOM}>
        <div className="max-w-md mx-auto">
          {error && <p className="text-sm font-bold text-[#b91c1c] mb-3">{error}</p>}
          <button
            type="submit"
            disabled={!canSubmit}
            className={`w-full flex items-center justify-center gap-2 font-extrabold text-lg py-4 cursor-pointer disabled:cursor-default ${canSubmit ? 'bg-[#ffed00] text-black' : 'bg-[#e4e4e4] text-[#555]'}`}
          >
            {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" strokeWidth={3} />}
            {!tier || maxQty === 0
              ? 'Sold out'
              : !method
                ? `Total ${money(total, setup.currency)} · choose cash or card`
                : `Record ${money(total, setup.currency)} ${method === 'card' ? 'card' : 'cash'} sale`}
          </button>
          <button type="button" onClick={onClose} disabled={busy} className="w-full font-bold py-3.5 mt-1 cursor-pointer disabled:opacity-50">
            Cancel
          </button>
        </div>
      </div>
    </form>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex gap-4 py-2.5 text-sm">
      <dt className="w-20 shrink-0 text-[#8a8a8a]">{label}</dt>
      <dd className={`flex-1 min-w-0 break-words ${strong ? 'font-bold' : ''}`}>{value}</dd>
    </div>
  );
}

// ── Event picker ──────────────────────────────────────────────────────────

/** Door staff before they can scan: their events are loading, none are
 *  given yet, or they have several and must say which one this is. */
function StaffEventGate({
  staffEvents, events, onChoose, organizer = false,
}: { staffEvents: string[] | null; events: EventItem[]; onChoose: (id: string) => void; organizer?: boolean }) {
  if (!staffEvents) {
    return (
      <div className="mx-4 py-16 flex flex-col items-center gap-3 text-white/70">
        <Loader2 className="w-7 h-7 text-[#ffed00] animate-spin" />
        <p className="text-sm">Loading your events…</p>
      </div>
    );
  }
  if (staffEvents.length === 0) {
    return (
      <div className="mx-4 bg-[#141414] border border-white/10 p-5">
        <CalendarDays className="w-8 h-8 text-[#ffed00]" />
        <p className="font-display font-extrabold text-xl mt-3">No events yet</p>
        <p className="text-sm text-white/65 mt-2 leading-relaxed">
          {organizer
            ? 'You don’t have an event on sale yet. Once one of your events is live, it appears here — sign out and in again to refresh.'
            : 'This login hasn’t been given an event to check. Ask the organiser or a Jazba admin to add one. It appears here straight away.'}
        </p>
      </div>
    );
  }
  return (
    <div className="mx-4">
      <p className="font-display font-extrabold text-xl">Which event are you checking?</p>
      <p className="text-sm text-white/60 mt-1">Tickets for other events won’t be accepted.</p>
      <div className="mt-4 space-y-2">
        {events.map((e) => (
          <button
            key={e.id}
            type="button"
            onClick={() => onChoose(e.id)}
            className="w-full flex items-center gap-3 bg-[#141414] border border-white/10 hover:border-[#ffed00] px-4 py-4 text-left cursor-pointer"
          >
            <CalendarDays className="w-5 h-5 text-[#ffed00] shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="font-bold truncate">{e.title}</p>
              <p className="text-xs text-white/55 truncate">{[eventWhen(e, null), eventVenue(e as any, null)].filter(Boolean).join(' · ')}</p>
            </div>
            <ChevronDown className="w-5 h-5 text-white/40 -rotate-90 shrink-0" />
          </button>
        ))}
      </div>
    </div>
  );
}

function EventPicker({
  events,
  allowAll,
  selectedId,
  onChoose,
  onClose,
}: {
  events: EventItem[];
  /** Admins may accept tickets for any event; door staff only their own. */
  allowAll: boolean;
  selectedId: string;
  onChoose: (id: string) => void;
  onClose: () => void;
}) {
  const { upcoming, past } = useMemo(() => {
    // Shows from the last two days still count as "now" (late finishes, time zones).
    const cutoff = Date.now() - 2 * 24 * 60 * 60 * 1000;
    const dated = events.map((e) => ({ e, ts: getEventTimestamp(e) }));
    return {
      upcoming: dated.filter((d) => d.ts === null || d.ts >= cutoff).sort((a, b) => (a.ts ?? Infinity) - (b.ts ?? Infinity)),
      past: dated
        .filter((d) => d.ts !== null && d.ts < cutoff)
        .sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0))
        .slice(0, 12),
    };
  }, [events]);

  const option = (id: string, title: string, sub: string) => (
    <button
      key={id || 'all'}
      type="button"
      onClick={() => onChoose(id)}
      className={`w-full flex items-center gap-3 px-5 py-3.5 text-left cursor-pointer ${selectedId === id ? 'bg-[#ffed00]' : 'hover:bg-[#f7f7f7]'}`}
    >
      <div className="flex-1 min-w-0">
        <p className="font-bold truncate">{title}</p>
        {sub && <p className="text-xs text-[#555] truncate mt-0.5">{sub}</p>}
      </div>
      {selectedId === id && <Check className="w-5 h-5 shrink-0" strokeWidth={3} />}
    </button>
  );

  return (
    <div className="fixed inset-0 z-40 bg-black/70 flex items-end justify-center" onClick={onClose}>
      <div className="bg-white text-black w-full max-w-md max-h-[85dvh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#e4e4e4]">
          <p className="font-display font-extrabold text-lg">Which event is this?</p>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 -m-1 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto" style={SAFE_BOTTOM}>
          {allowAll && option('', 'All events', 'Accept tickets for any event')}
          {allowAll && events.length === 0 && (
            <p className="px-5 py-4 text-sm text-[#666] flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading events…
            </p>
          )}
          {upcoming.length > 0 && <p className={`${overline} text-[#8a8a8a] px-5 pt-4 pb-1`}>Upcoming</p>}
          {upcoming.map(({ e }) => option(e.id, e.title, [eventWhen(e, null), eventVenue(e as any, null)].filter(Boolean).join(' · ')))}
          {past.length > 0 && <p className={`${overline} text-[#8a8a8a] px-5 pt-4 pb-1`}>Past</p>}
          {past.map(({ e }) => option(e.id, e.title, [eventWhen(e, null), eventVenue(e as any, null)].filter(Boolean).join(' · ')))}
        </div>
      </div>
    </div>
  );
}
