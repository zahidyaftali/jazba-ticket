import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertCircle, Check, Download, Loader2, Send, Star, Wallet } from 'lucide-react';
import TicketCard from './TicketCard';
import { categoryLabel } from '../data';
import { EventItem, seatText } from '../types';
import { AddToCalendar, DirectionsLink } from './AddToCalendar';
import { TicketView, claimTicket, downloadTicket, reviewEvent, sendPass, takeBackPass, viewTicket } from '../services/ticketService';

const field = 'w-full bg-[#f7f7f7] rounded-lg px-4 h-12 text-base text-black placeholder-[#8a8a8a]';
const label = 'text-sm font-bold block mb-1.5';
const dark = 'inline-flex items-center justify-center gap-2 bg-black text-white px-5 h-12 text-sm font-bold cursor-pointer hover:bg-neutral-800 transition-colors disabled:opacity-60';
const light = 'inline-flex items-center justify-center gap-2 bg-[#f2f2f2] text-black px-5 h-12 text-sm font-bold cursor-pointer hover:bg-[#e8e8e8] transition-colors disabled:opacity-60';

/** /ticket/<number>: an order or a sent ticket, from its private link
 *  (?k=…) or for the signed-in buyer. */
export default function TicketPage({ signedIn, authChecked, events }: { signedIn: boolean; authChecked: boolean; events: EventItem[] }) {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const k = params.get('k') || '';
  const navigate = useNavigate();
  const { hash, pathname, search } = useLocation();
  const [t, setT] = useState<TicketView | null>(null);
  const [error, setError] = useState('');
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(() => viewTicket(id, k).then((v) => { setT(v); setError(''); }, (e) => setError(e.message)), [id, k]);
  useEffect(() => {
    if (authChecked) void load();
  }, [authChecked, signedIn, load]);
  useEffect(() => {
    if (t && hash === '#review') document.getElementById('review')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [!!t, hash]);

  const run = async (name: string, work: () => Promise<unknown>, done = '') => {
    setBusy(name);
    setProblem('');
    setNotice('');
    try {
      await work();
      if (done) setNotice(done);
      return true;
    } catch (err: any) {
      setProblem(err?.message || 'That didn’t work. Please try again.');
      return false;
    } finally {
      setBusy('');
    }
  };

  if (error) {
    return (
      <div className="jz-page min-h-[60vh] flex items-center justify-center px-6 text-center">
        <div className="max-w-md">
          <AlertCircle className="w-9 h-9 mx-auto text-[#be6464]" />
          <h1 className="font-display font-bold text-2xl mt-4">We can’t open this ticket</h1>
          <p className="text-sm text-[#666] mt-3 leading-relaxed">{error}</p>
          <div className="flex flex-wrap gap-3 justify-center mt-6">
            {!signedIn && <button type="button" className={dark} onClick={() => navigate('/login', { state: { redirectTo: pathname + search } })}>Sign in</button>}
            <button type="button" className={light} onClick={() => navigate('/help')}>Get help</button>
          </div>
        </div>
      </div>
    );
  }
  if (!t) {
    return <div className="jz-page min-h-[60vh] flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin" aria-label="Opening your ticket" /></div>;
  }

  const event = events.find((e) => e.id === t.eventId);
  const usable = !t.cancelled && t.paid && t.quantity > 0;
  return (
    <div className="jz-page bg-white text-black pb-16" id="ticket-page">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 pt-8">
        <h1 className="font-display font-bold text-3xl leading-[0.95]">{t.kind === 'ticket' ? `${t.holderName}, here’s your ticket` : t.quantity === 1 ? 'Your ticket' : 'Your tickets'}</h1>

        <div className="mt-6 md:flex md:items-start md:gap-8">
        <div className="flex justify-center shrink-0 md:w-[380px]">
          <TicketCard
            code={t.id}
            title={t.event.title}
            category={t.event.category && categoryLabel(t.event.category)}
            image={t.event.image}
            date={t.event.date}
            time={t.event.time}
            venue={t.event.venue}
            tierName={t.tierName}
            holderName={t.holderName}
            quantity={t.quantity}
            seat={t.seat ? seatText(t.seat) : ''}
            noCode={!usable || t.past}
            status={t.cancelled ? 'Cancelled' : !t.paid ? 'Payment not confirmed' : t.past ? 'Event over' : t.quantity > 0 ? undefined : 'All sent'}
          />
        </div>

        {usable && !t.past && (
          <div className="flex flex-wrap md:flex-col md:items-start gap-3 mt-6 md:mt-0">
            <button type="button" className={dark} disabled={busy === 'pdf'} onClick={() => run('pdf', () => downloadTicket(t.id, k))}>
              {busy === 'pdf' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4 text-[#ffed00]" />} Download PDF
            </button>
            {t.wallet && <a href={t.wallet} target="_blank" rel="noopener noreferrer" className={dark}><Wallet className="w-4 h-4 text-[#ffed00]" /> Add to Google Wallet</a>}
            {event && <AddToCalendar event={event} extras={{ orderId: t.id }} />}
            {event && <DirectionsLink event={event} />}
          </div>
        )}
        </div>

        {t.others.length > 0 && (
          <p className="text-sm mt-5">
            <span className="text-[#666]">Also in this order: </span>
            {t.others.map((x, i) => <React.Fragment key={x.id}>{i > 0 && ', '}<a className="font-bold underline underline-offset-2" href={new URL(x.url).pathname + new URL(x.url).search}>{x.label}</a></React.Fragment>)}
          </p>
        )}

        <div aria-live="polite">
          {problem && <p className="flex gap-2 text-sm font-bold text-[#be6464] mt-4"><AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> {problem}</p>}
          {notice && <p className="flex gap-2 text-sm font-bold mt-4"><Check className="w-4 h-4 shrink-0 mt-0.5" /> {notice}</p>}
        </div>

        {t.kind === 'order' && !t.cancelled && !t.past && t.passes.length > 0 && (
          <section className="mt-9">
            <h2 className="font-display font-bold text-xl">Send a ticket to a friend</h2>
            <p className="text-sm text-[#666] mt-1.5 leading-relaxed">They get their own ticket by email with a new QR code, and yours for that place stops working. You can take it back until it’s used.</p>
            <ul className="mt-3">
              {t.passes.map((p, i) => (
                <React.Fragment key={p.id}>
                  <PassRow
                    name={p.seat || `Ticket ${i + 1}`}
                    pass={p}
                    busy={busy}
                    onSend={(name, email) => run(p.id, async () => {
                      const r = await sendPass(t.id, k, p.id, name, email);
                      await load();
                      if (!r.emailed) throw new Error(`${name}’s ticket is ready, but the email didn’t go out. Take the ticket back and send it again.`);
                    }, `Sent to ${name} at ${email}.`)}
                    onTakeBack={() => run(p.id, async () => { await takeBackPass(t.id, k, p.id); await load(); }, 'The ticket is yours again. Download your PDF again to be sure you have the right one.')}
                  />
                </React.Fragment>
              ))}
            </ul>
          </section>
        )}

        {t.guest && (
          <section className="mt-9 bg-[#f7f7f7] rounded-xl p-5">
            <h2 className="font-display font-bold text-lg">Keep this order in an account</h2>
            <p className="text-sm text-[#666] mt-1.5">Find all your tickets in one place, and follow organisers you like.</p>
            {signedIn ? (
              <button type="button" className={`${dark} mt-4`} disabled={!!busy} onClick={() => run('claim', async () => { await claimTicket(t.id, k); await load(); }, 'Saved. You’ll find it under My tickets.')}>Save to my account</button>
            ) : (
              <button type="button" className={`${dark} mt-4`} onClick={() => navigate('/signup', { state: { redirectTo: pathname + search } })}>Create an account</button>
            )}
          </section>
        )}

        {(t.canReview || t.reviewed) && <ReviewBox done={t.reviewed} busy={busy === 'review'} onSave={(stars, text) => run('review', async () => { await reviewEvent(t.id, k, stars, text); await load(); })} />}
      </div>
    </div>
  );
}

function PassRow({ name, pass, busy, onSend, onTakeBack }: {
  name: string;
  pass: TicketView['passes'][number];
  busy: string;
  onSend: (name: string, email: string) => Promise<boolean>;
  onTakeBack: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [friend, setFriend] = useState('');
  const [email, setEmail] = useState('');
  const mine = busy === pass.id;
  return (
    <li className="py-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 text-sm">
          <span className="font-bold block">{name}</span>
          <span className="text-[#666] block break-words">{pass.used ? 'Used at the door' : pass.sentTo ? `Sent to ${pass.sentTo.name} (${pass.sentTo.email})` : 'With you'}</span>
        </div>
        {!pass.problem && (pass.sentTo ? (
          <button type="button" className={`${light} shrink-0`} disabled={!!busy} onClick={() => { if (window.confirm(`Take the ticket back from ${pass.sentTo!.name}? Their QR code will stop working.`)) void onTakeBack(); }}>{mine ? 'Working…' : 'Take back'}</button>
        ) : (
          <button type="button" className={`${light} shrink-0`} aria-expanded={open} disabled={!!busy} onClick={() => setOpen(!open)}><Send className="w-4 h-4" /> Send</button>
        ))}
      </div>
      {open && !pass.sentTo && (
        <form
          className="grid sm:grid-cols-2 gap-4 mt-3 mb-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await onSend(friend.trim(), email.trim())) setOpen(false);
          }}
        >
          <label><span className={label}>Friend’s name</span><input className={field} value={friend} onChange={(e) => setFriend(e.target.value)} required maxLength={80} autoComplete="off" /></label>
          <label><span className={label}>Friend’s email</span><input className={field} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={200} autoComplete="off" /></label>
          <button type="submit" className={`${dark} sm:justify-self-start`} disabled={!!busy}>{mine ? <><Loader2 className="w-4 h-4 animate-spin" /> Sending…</> : 'Send ticket'}</button>
        </form>
      )}
    </li>
  );
}

function ReviewBox({ done, busy, onSave }: { done: boolean; busy: boolean; onSave: (stars: number, text: string) => Promise<boolean> }) {
  const [stars, setStars] = useState(0);
  const [text, setText] = useState('');
  if (done) return <p className="mt-9 text-sm font-bold flex gap-2" id="review"><Check className="w-4 h-4 mt-0.5" /> Thank you for your review.</p>;
  return (
    <section className="mt-9" id="review">
      <h2 className="font-display font-bold text-xl">How was it?</h2>
      <div className="flex gap-1 mt-3" role="radiogroup" aria-label="Stars">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`} onClick={() => setStars(n)} className="w-11 h-11 flex items-center justify-center cursor-pointer">
            <Star className={`w-7 h-7 ${n <= stars ? 'fill-[#ffed00] text-black' : 'text-[#8a8a8a]'}`} />
          </button>
        ))}
      </div>
      <label className="block mt-3"><span className={label}>Tell others about it (optional)</span><textarea className="w-full bg-[#f7f7f7] rounded-lg px-4 py-3 text-base h-28" maxLength={1500} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <p className="text-xs text-[#666] mt-2">Shown with your first name after our team has checked it.</p>
      <button type="button" className={`${dark} mt-4`} disabled={!stars || busy} onClick={() => void onSave(stars, text)}>{busy ? 'Sending…' : 'Send review'}</button>
    </section>
  );
}
