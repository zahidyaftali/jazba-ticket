import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft, MapPin, Clock, Check,
  ShieldCheck, Globe, Calendar, Loader2, Minus, Plus, AlertCircle, Lock,
  Copy, ImageUp, Smartphone, CreditCard,
} from 'lucide-react';
import {
  EventItem, TicketTier, computeOrderTotals, defaultTier, getAvailableTiers, findPromo, promoPackagesNote, promoTimingReason,
  orderDiscount, salePrice, promoQuantityNote,
} from '../types';
import { SaleBanner } from './SaleBadge';
import { auth } from '../firebase';
import { formatMoney as formatLocalMoney, regionForEvent } from '../currency';
import {
  EASYPAISA_ACCOUNT, EASYPAISA_ACCOUNT_DISPLAY, PreparedScreenshot,
  prepareScreenshot, submitEasypaisaOrder,
} from '../services/easypaisaService';
import { GlowField } from './Decor';
import { tierState, useAvailability } from '../useAvailability';
import { checkPromoCode } from '../services/organizerToolsService';
import { MIN_CHARGE_MINOR, USD_RATES } from '../../api/_lib/currencyRates';
import { consentWording } from '../../api/_lib/consent';
import { refForEvent } from '../tracking';
import { useSeatHold } from './seating/useSeatHold';

interface CheckoutPageProps {
  event: EventItem;
  initialQuantity?: number;
  initialTier?: TicketTier;
  /** A code applied on the event page; used only if it still works. */
  initialPromo?: string;
  /** Seats chosen on the event page, for an event with a seating plan. */
  seats?: string[];
  onChangeSeats?: () => void;
  onBack: () => void;
}

type Region = 'PK' | 'UK' | 'US';

interface RegionProfile {
  currencyLabel: string;
}

// Currency follows the visitor's location; payment always runs through
// Stripe's own hosted Checkout page — never embedded on this site.
const REGION_PROFILES: Record<Region, RegionProfile> = {
  PK: { currencyLabel: 'Pakistani Rupee (PKR)' },
  UK: { currencyLabel: 'Pound Sterling (GBP)' },
  US: { currencyLabel: 'US Dollar (USD)' },
};

// Card goes through Stripe's hosted page; Easypaisa is a manual transfer
// the team verifies from the uploaded receipt before emailing tickets.
type PaymentMethod = 'card' | 'easypaisa';

const PAYMENT_METHODS: { id: PaymentMethod; title: string; note: string }[] = [
  { id: 'card', title: 'Card', note: 'Visa, Mastercard & more via Stripe' },
  { id: 'easypaisa', title: 'Easypaisa', note: 'Mobile account transfer in PKR' },
];

export default function CheckoutPage({
  event,
  initialQuantity = 1,
  initialTier = 'general',
  initialPromo = '',
  seats,
  onChangeSeats,
  onBack,
}: CheckoutPageProps) {
  // The chosen seats are kept for this buyer from the moment the checkout
  // opens, until the time shown runs out.
  const seated = !!event.seating;
  const seatHold = useSeatHold(event.id, seated, initialTier, initialQuantity, seats || []);
  const orderSeats = seated ? seatHold.seats || seats || [] : undefined;
  const [redirecting, setRedirecting] = useState(false);
  const [payError, setPayError] = useState('');
  const [ticketCount, setTicketCount] = useState(initialQuantity);
  // Only packages the event offers are shown; fall back to the default pick
  // if the requested tier isn't available for this event.
  const availableTiers = getAvailableTiers(event);
  const [ticketTier, setTicketTier] = useState<TicketTier>(
    availableTiers.some((t) => t.tier === initialTier) ? initialTier : defaultTier(availableTiers)
  );
  // Checkout is login-gated, so prefill from the signed-in account.
  const [fullName, setFullName] = useState(auth.currentUser?.displayName || '');
  const [emailAddress, setEmailAddress] = useState(auth.currentUser?.email || '');

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('card');

  // Easypaisa — phone + receipt screenshot, sent to the team for verification
  const [phone, setPhone] = useState('');
  const [screenshot, setScreenshot] = useState<PreparedScreenshot | null>(null);
  const [screenshotName, setScreenshotName] = useState('');
  const [preparingShot, setPreparingShot] = useState(false);
  const [epSubmitting, setEpSubmitting] = useState(false);
  const [epError, setEpError] = useState('');
  const [epResult, setEpResult] = useState<{ orderRef: string; amountPkr: number; seat?: string; seatProblem?: boolean } | null>(null);
  const [copied, setCopied] = useState<'amount' | 'account' | ''>('');

  // Terms (required) and optional updates from the organiser — unticked
  // until the buyer chooses; buying a ticket is never consent by itself.
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [termsError, setTermsError] = useState(false);
  const [mktEmail, setMktEmail] = useState(false);
  const [mktWhatsapp, setMktWhatsapp] = useState(false);
  const [mktPhone, setMktPhone] = useState('');
  const [mktPhoneError, setMktPhoneError] = useState(false);
  const organizerName = (event.organizerName || '').trim();
  const offersConsent = !!event.organizerId && !!organizerName;
  const consentText = consentWording(organizerName);

  // A code that covers the whole price: tickets are issued without a payment.
  const [freeSubmitting, setFreeSubmitting] = useState(false);
  const [freeError, setFreeError] = useState('');
  const [freeResult, setFreeResult] = useState<{ orderId: string; emailedTo: string } | null>(null);
  const navigate = useNavigate();

  // Promo — appliedPromo is the code that passed the check ('' when none)
  const [promoCode, setPromoCode] = useState(initialPromo);
  const [appliedPromo, setAppliedPromo] = useState(() => (findPromo(initialPromo, event.id) ? initialPromo : ''));
  const [promoError, setPromoError] = useState('');
  const [promoChecking, setPromoChecking] = useState(false);

  // Tickets left per type (site events). The payment server checks again.
  const avail = useAvailability(event);
  const currentTier = availableTiers.find((t) => t.tier === ticketTier);
  const currentState = currentTier ? tierState(currentTier, avail) : null;
  const maxQty = Math.max(1, Math.min(10, currentState?.left ?? 10));
  useEffect(() => {
    // Seats already chosen: their number and package don't change here.
    if (seated) return;
    if (ticketCount > maxQty) setTicketCount(maxQty);
    // A type that sold out or closed while the page was open: pick another.
    if (currentTier && currentState && !currentState.open) {
      const next = availableTiers.find((t) => tierState(t, avail).open);
      if (next && next.tier !== ticketTier) setTicketTier(next.tier);
    }
  }, [seated, maxQty, ticketCount, currentTier, currentState, avail, availableTiers, ticketTier]);

  // Region is resolved from the visitor's IP — the checkout adapts automatically.
  const [paymentRegion, setPaymentRegion] = useState<Region>('US');
  const [isDetecting, setIsDetecting] = useState(true);
  const [detectedPlace, setDetectedPlace] = useState('');

  useEffect(() => {
    setIsDetecting(true);
    fetch('https://ipapi.co/json/')
      .then((res) => {
        if (!res.ok) throw new Error('geo lookup failed');
        return res.json();
      })
      .then((data) => {
        const cc = (data?.country_code || '').toUpperCase();
        const place = [data?.city, data?.country_name].filter(Boolean).join(', ');
        setDetectedPlace(place);
        let region: Region = 'US';
        if (cc === 'PK') region = 'PK';
        else if (cc === 'GB' || cc === 'UK') region = 'UK';
        setPaymentRegion(region);
      })
      .catch(() => {
        // Fallback: infer from timezone, otherwise international card checkout
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
        let region: Region = 'US';
        if (tz.includes('Karachi')) region = 'PK';
        else if (tz.includes('London')) region = 'UK';
        setPaymentRegion(region);
        setDetectedPlace('');
      })
      .finally(() => setIsDetecting(false));
  }, []);

  // An event priced in pounds is paid in pounds by everyone, by card (the
  // payment server enforces the same); other events follow the visitor.
  const poundsOnly = event.priceCurrency === 'GBP';
  const chargeRegion = regionForEvent(event, paymentRegion);
  const methods = poundsOnly ? PAYMENT_METHODS.filter((m) => m.id === 'card') : PAYMENT_METHODS;
  const profile = REGION_PROFILES[chargeRegion];
  const currency = chargeRegion === 'PK' ? 'PKR' : chargeRegion === 'UK' ? 'GBP' : 'USD';

  // Same maths as the payment server, so the total shown is the amount charged.
  const unitPrice = availableTiers.find((t) => t.tier === ticketTier)?.price ?? 0;
  // A code can be accepted yet give no discount on the chosen package; the
  // note then names the packages it does cover. A running sale and a code
  // don't add up: the bigger one applies.
  const discount = orderDiscount(appliedPromo, event.id, availableTiers.find((t) => t.tier === ticketTier));
  const discountRate = discount.rate;
  const promoNote = promoPackagesNote(appliedPromo, event, ticketTier) || (appliedPromo ? discount.note : '');
  const totals = computeOrderTotals(unitPrice, ticketCount, discountRate);
  // A code limited to a few tickets per order, or with few discounted tickets left.
  const promoLimit = discount.usesCode ? promoQuantityNote(appliedPromo, event.id, ticketCount) : '';
  // Same rounding as the payment server (toChargeAmount): what a card would be charged.
  const chargeMinor = currency === 'PKR' ? Math.round(totals.total * USD_RATES.PKR) * 100 : Math.round(totals.total * USD_RATES[currency] * 100);
  const isFree = discount.usesCode && totals.total === 0;
  // Someone who has already sent an Easypaisa transfer can always submit it:
  // if their seats went meanwhile, the team agrees others with them.
  const seatsReady = !seated || seatHold.state === 'ok' || (paymentMethod === 'easypaisa' && !isFree && !!screenshot && seatHold.state !== 'loading');
  const belowMinimum = !isFree && chargeMinor > 0 && chargeMinor < MIN_CHARGE_MINOR[currency];
  const minimumLabel =
    currency === 'PKR'
      ? `Rs ${(MIN_CHARGE_MINOR.PKR / 100).toLocaleString('en-US')}`
      : `${currency === 'GBP' ? '£' : '$'}${(MIN_CHARGE_MINOR[currency] / 100).toFixed(2)}`;

  // Local pricing follows the detected region — same shared rates as the
  // rest of the site, so card prices and checkout totals always match.
  const formatMoney = (usdAmount: number) => formatLocalMoney(usdAmount, chargeRegion, { precise: true });

  const handleApplyPromo = async () => {
    const clean = promoCode.trim().toUpperCase();
    if (!clean) return;
    if (findPromo(clean, event.id)) {
      setAppliedPromo(clean);
      setPromoError('');
      return;
    }
    // A built-in code before or after its dates (e.g. an early-bird offer).
    const timing = promoTimingReason(clean, event.id);
    if (timing) {
      setPromoError(timing);
      setAppliedPromo('');
      return;
    }
    // An organiser's own code: checked by the server first.
    setPromoChecking(true);
    const check = await checkPromoCode(clean, event.id);
    setPromoChecking(false);
    if (check.ok === true) {
      setAppliedPromo(clean);
      setPromoError('');
    } else {
      setPromoError((check as { reason: string }).reason || 'That code isn\'t valid.');
      setAppliedPromo('');
    }
  };

  // Hands off to Stripe's own hosted Checkout page — payment happens
  // entirely on checkout.stripe.com, never inside this site. Stripe then
  // redirects the browser back to /checkout/success, which verifies the
  // payment server-side and writes the booking.
  /** The marketing ticks as the payment server reads them (consent.ts). */
  const marketingPayload = () =>
    offersConsent && (mktEmail || mktWhatsapp) ? { email: mktEmail, whatsapp: mktWhatsapp, phone: mktWhatsapp ? mktPhone.trim() : '' } : undefined;

  /** Name, email, WhatsApp number (if ticked) and the terms box, in that order. */
  const checkDetails = (): boolean => {
    const focus = (id: string) => {
      const el = document.getElementById(id);
      el?.focus();
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    if (!seatsReady) {
      focus('checkout-seats');
      return false;
    }
    if (!fullName.trim() || !emailAddress.trim()) {
      focus('checkout-name-input');
      return false;
    }
    if (promoLimit) {
      focus('checkout-promo-input');
      return false;
    }
    // Same check as the server (api/_lib/consent.ts), which would otherwise
    // drop the WhatsApp tick without saying so.
    const waPhone = mktPhone.trim();
    if (offersConsent && mktWhatsapp && (!/^\+?[\d\s()-]{7,20}$/.test(waPhone) || waPhone.replace(/\D/g, '').length < 7)) {
      setMktPhoneError(true);
      focus('checkout-whatsapp-input');
      return false;
    }
    if (!acceptedTerms) {
      setTermsError(true);
      focus('checkout-terms');
      return false;
    }
    return true;
  };

  const handleFreeOrder = async () => {
    if (!checkDetails()) return;
    const user = auth.currentUser;
    if (!user) {
      setFreeError('You need to be signed in to get tickets. Please log in and try again.');
      return;
    }
    setFreeError('');
    setFreeSubmitting(true);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/free-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: event.id,
          tier: ticketTier,
          quantity: ticketCount,
          seats: orderSeats,
          promoCode: appliedPromo,
          idToken,
          fullName: fullName.trim(),
          email: emailAddress.trim(),
          acceptedTerms: true,
          marketing: marketingPayload(),
          ref: refForEvent(event.id),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.orderId) throw new Error(data.error || 'Your tickets couldn’t be issued. Please try again.');
      setFreeResult({ orderId: data.orderId, emailedTo: data.emailedTo || '' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      setFreeError(err?.message || 'Your tickets couldn’t be issued. Please try again.');
    } finally {
      setFreeSubmitting(false);
    }
  };

  const handleStartStripeCheckout = async () => {
    if (!checkDetails()) return;
    if (belowMinimum) {
      // The note beside the card button says why; bring it into view.
      document.getElementById('checkout-minimum-note')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const user = auth.currentUser;
    if (!user) {
      setPayError('You need to be signed in to pay. Please log in and try again.');
      return;
    }

    setPayError('');
    setRedirecting(true);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/create-checkout-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: event.id,
          tier: ticketTier,
          quantity: ticketCount,
          seats: orderSeats,
          promoCode: appliedPromo,
          currency,
          idToken,
          fullName,
          email: emailAddress.trim(),
          acceptedTerms: true,
          marketing: marketingPayload(),
          ref: refForEvent(event.id),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Could not start the payment. Please try again.');
      }
      // Full-page navigation to Stripe's hosted Checkout — we leave the site here.
      window.location.href = data.url;
    } catch (err: any) {
      console.error('Failed to start Stripe checkout:', err);
      setPayError(err?.message || 'Could not start the payment. Please try again.');
      setRedirecting(false);
    }
  };

  // Easypaisa is always paid in rupees, whatever currency the page shows.
  const easypaisaAmount = formatLocalMoney(totals.total, 'PK');
  const selectedTierName = availableTiers.find((t) => t.tier === ticketTier)?.name || ticketTier;

  const copyValue = async (key: 'amount' | 'account', value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied(''), 1800);
    } catch { /* clipboard blocked — the value is still on screen */ }
  };

  const handleScreenshotChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // lets the same file be picked again after an error
    if (!file) return;
    setEpError('');
    setPreparingShot(true);
    try {
      setScreenshot(await prepareScreenshot(file));
      setScreenshotName(file.name);
    } catch (err: any) {
      setEpError(err?.message || 'We couldn\'t read that image. Please try another screenshot.');
    } finally {
      setPreparingShot(false);
    }
  };

  const handleSubmitEasypaisa = async () => {
    const focusField = (id: string) => {
      const el = document.getElementById(id);
      el?.focus();
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    if (!checkDetails()) return;
    if (!phone.trim()) {
      setEpError('Please enter your phone number so we can reach you about this payment.');
      focusField('checkout-phone-input');
      return;
    }
    if (!screenshot) {
      setEpError('Please upload a screenshot of your Easypaisa payment.');
      focusField('checkout-screenshot-drop');
      return;
    }
    const user = auth.currentUser;
    if (!user) {
      setEpError('You need to be signed in to buy tickets. Please log in and try again.');
      return;
    }

    setEpError('');
    setEpSubmitting(true);
    try {
      const idToken = await user.getIdToken();
      const result = await submitEasypaisaOrder({
        eventId: event.id,
        tier: ticketTier,
        quantity: ticketCount,
        seats: orderSeats,
        promoCode: appliedPromo,
        idToken,
        fullName,
        email: emailAddress,
        phone: phone.trim(),
        screenshot: { type: screenshot.type, data: screenshot.data },
        acceptedTerms: true,
        marketing: marketingPayload(),
        ref: refForEvent(event.id),
      });
      setEpResult(result);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      console.error('Failed to submit Easypaisa payment:', err);
      setEpError(err?.message || 'Could not submit your payment. Please try again.');
    } finally {
      setEpSubmitting(false);
    }
  };

  const overline = 'text-[10px] font-bold tracking-[0.18em] uppercase';

  if (epResult) {
    return (
      <div className="jz-page min-h-[70vh] bg-white flex items-center justify-center px-4 sm:px-6 py-16">
        <div className="max-w-md w-full text-center">
          <span className="w-14 h-14 rounded-full bg-black mx-auto flex items-center justify-center">
            <Check className="w-7 h-7 text-[#ffed00]" />
          </span>
          <h1 className="font-display font-bold text-3xl mt-6">Payment submitted</h1>
          <p className="text-sm text-[#666] mt-3 leading-relaxed">
            Thank you — we've received your Easypaisa payment details. Once our team has confirmed the
            transfer, we'll email your ticket confirmation to <span className="font-bold text-black break-all">{emailAddress}</span>.
          </p>

          <div className="border border-black text-left mt-8 divide-y divide-[#f2f2f2]">
            {[
              ['Reference', epResult.orderRef],
              ['Event', event.title],
              ['Tickets', `${ticketCount} × ${selectedTierName}`],
              ...(epResult.seat ? [['Seats', epResult.seat]] : []),
              ['Amount sent', `Rs ${epResult.amountPkr.toLocaleString()}`],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 px-5 py-3.5 text-sm">
                <span className="text-[#666] shrink-0">{label}</span>
                <span className="font-bold text-right">{value}</span>
              </div>
            ))}
          </div>
          {epResult.seatProblem && (
            <p className="text-sm font-bold text-[#be6464] mt-4">Your seats were taken while you were paying. We have your payment and will contact you to agree other seats.</p>
          )}
          <p className="text-xs text-[#8a8a8a] mt-4">Keep your reference handy — quote it if you contact us about this order.</p>

          <button
            type="button"
            onClick={onBack}
            className="w-full bg-black text-white py-4 mt-8 font-bold text-sm cursor-pointer hover:bg-neutral-800 transition-colors"
          >
            Back to event
          </button>
        </div>
      </div>
    );
  }

  if (freeResult) {
    return (
      <div className="jz-page min-h-[70vh] bg-white flex items-center justify-center px-4 sm:px-6 py-16">
        <div className="max-w-md w-full text-center">
          <span className="w-14 h-14 rounded-full bg-black mx-auto flex items-center justify-center">
            <Check className="w-7 h-7 text-[#ffed00]" />
          </span>
          <h1 className="font-display font-bold text-3xl mt-6">You’re going!</h1>
          <p className="text-sm text-[#666] mt-3 leading-relaxed">
            Your code covered the full price, so there was nothing to pay.{' '}
            {freeResult.emailedTo ? (
              <>Your tickets are on their way to <span className="font-bold text-black break-all">{freeResult.emailedTo}</span>.</>
            ) : (
              <>We couldn’t email your tickets just now, but they’re saved under My tickets in your account.</>
            )}
          </p>
          <div className="border border-black text-left mt-8 divide-y divide-[#f2f2f2]">
            {[
              ['Order', freeResult.orderId],
              ['Event', event.title],
              ['Tickets', `${ticketCount} × ${selectedTierName}`],
              ...(seatHold.label ? [['Seats', seatHold.label]] : []),
              ['Paid', 'Free'],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 px-5 py-3.5 text-sm">
                <span className="text-[#666] shrink-0">{label}</span>
                <span className="font-bold text-right">{value}</span>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => navigate('/dashboard?tab=passes')}
            className="w-full bg-black text-white py-4 mt-8 font-bold text-sm cursor-pointer hover:bg-neutral-800 transition-colors"
          >
            See my tickets
          </button>
        </div>
      </div>
    );
  }

  // Announced events with no ticket types yet: nothing to buy.
  if (availableTiers.length === 0) {
    return (
      <div className="jz-page min-h-[70vh] bg-white flex items-center justify-center px-6 text-center">
        <div className="max-w-md">
          <span className="text-[10px] font-bold tracking-[0.18em] uppercase bg-[#ffed00] text-black px-3 py-1.5 inline-block">On sale soon</span>
          <h1 className="font-display font-bold text-2xl mt-5">Tickets aren't on sale yet</h1>
          <p className="text-sm text-[#666] mt-2">Tickets for {event.title} will be released soon. Check back on the event page.</p>
          <button
            type="button"
            onClick={onBack}
            className="mt-8 bg-black text-white px-6 py-4 font-bold text-sm cursor-pointer hover:bg-neutral-800 transition-colors"
          >
            Back to event
          </button>
        </div>
      </div>
    );
  }

  if (redirecting) {
    return (
      <div className="jz-page min-h-[70vh] bg-white flex items-center justify-center px-6 text-center">
        <div>
          <Loader2 className="w-10 h-10 animate-spin mx-auto" />
          <h1 className="font-display font-bold text-2xl mt-6">Taking you to Stripe…</h1>
          <p className="text-sm text-[#666] mt-2">You'll pay on Stripe's secure checkout page, then land back here.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="jz-page bg-white min-h-screen text-black pb-24" id="checkout-page-root">

      {/* ── TOP STRIP ─────────────────────────────────────────── */}
      <div className="border-b border-[#f2f2f2]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 h-14 flex items-center justify-between">
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-2 text-black hover:opacity-60 text-sm font-bold transition-opacity cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to event</span>
          </button>
          <span className={`${overline} text-[#8a8a8a] flex items-center gap-1.5`}>
            <ShieldCheck className="w-3.5 h-3.5" /> Secure checkout
          </span>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8">

        {/* Bookings are only created after Stripe confirms the charge — the
            form itself never submits (Enter key must not skip payment). */}
        <form onSubmit={(e) => e.preventDefault()} className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start pt-10">

          {/* LEFT — configurator column */}
          <div className="lg:col-span-7">

            <h1 className="font-display font-bold text-3xl sm:text-4xl leading-[0.95]">Checkout</h1>
            <p className="text-[#666] text-sm mt-3 max-w-lg">
              Confirm your details, then pay by card on Stripe's secure checkout page or send the total by Easypaisa — your tickets arrive by email.
            </p>

            {/* Detected location banner */}
            <div className="flex items-center gap-3 border border-[#e4e4e4] px-5 py-4 mt-8">
              <Globe className="w-5 h-5 shrink-0" />
              {isDetecting ? (
                <span className="text-sm text-[#666] flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Detecting your location…
                </span>
              ) : (
                <div className="text-sm">
                  <span className="font-bold">
                    {detectedPlace || (paymentRegion === 'PK' ? 'Pakistan' : paymentRegion === 'UK' ? 'United Kingdom' : 'International')}
                  </span>
                  <span className="text-[#666]">
                    {poundsOnly
                      ? ` — this event is priced in pounds, so you pay in ${profile.currencyLabel} wherever you are.`
                      : ` — prices shown in ${profile.currencyLabel}.`}
                  </span>
                </div>
              )}
            </div>

            {/* 1 · Your details */}
            <div className="mt-10">
              <div className="flex items-baseline gap-3 border-b border-black pb-3">
                <span className="font-display font-bold text-lg">1</span>
                <h2 className="font-display font-bold text-xl">Your details</h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-6 pt-6">
                <div>
                  <label className={`${overline} text-[#666] block mb-2`}>Full name</label>
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Liam Hall"
                    required
                    className="w-full bg-white px-0 py-3 text-base text-black placeholder-[#8a8a8a]"
                    id="checkout-name-input"
                  />
                </div>
                <div>
                  <label className={`${overline} text-[#666] block mb-2`}>Email address</label>
                  <input
                    type="email"
                    value={emailAddress}
                    onChange={(e) => setEmailAddress(e.target.value)}
                    placeholder="you@example.com"
                    required
                    className="w-full bg-white px-0 py-3 text-base text-black placeholder-[#8a8a8a]"
                    id="checkout-email-input"
                  />
                  <p className="text-xs text-[#8a8a8a] mt-2">Tickets are delivered to this address.</p>
                </div>
              </div>

              {/* Optional, unticked: buying a ticket is never consent by itself. */}
              {offersConsent && (
                <fieldset className="mt-8">
                  <legend className={`${overline} text-[#666] mb-3`}>
                    Updates from {organizerName} <span className="normal-case tracking-normal font-normal">(optional)</span>
                  </legend>
                  <label className="flex items-start gap-3 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mktEmail}
                      onChange={(e) => setMktEmail(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-black shrink-0 cursor-pointer"
                    />
                    <span className="text-[#444] leading-relaxed">{consentText.email}</span>
                  </label>
                  <label className="flex items-start gap-3 text-sm cursor-pointer mt-3">
                    <input
                      type="checkbox"
                      checked={mktWhatsapp}
                      onChange={(e) => {
                        setMktWhatsapp(e.target.checked);
                        if (!e.target.checked) setMktPhoneError(false);
                      }}
                      className="mt-0.5 w-4 h-4 accent-black shrink-0 cursor-pointer"
                    />
                    <span className="text-[#444] leading-relaxed">{consentText.whatsapp}</span>
                  </label>
                  {mktWhatsapp && (
                    <div className="pl-7 mt-3 max-w-xs">
                      <label htmlFor="checkout-whatsapp-input" className={`${overline} text-[#666] block mb-2`}>WhatsApp number</label>
                      <input
                        id="checkout-whatsapp-input"
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        value={mktPhone}
                        onChange={(e) => {
                          setMktPhone(e.target.value);
                          setMktPhoneError(false);
                        }}
                        placeholder="+44 7XXX XXXXXX"
                        aria-invalid={mktPhoneError}
                        aria-describedby={mktPhoneError ? 'checkout-whatsapp-error' : undefined}
                        className="w-full bg-white px-0 py-3 text-base text-black placeholder-[#8a8a8a]"
                      />
                      {mktPhoneError && (
                        <p id="checkout-whatsapp-error" className="text-xs font-bold text-[#be6464] mt-2">
                          Enter your WhatsApp number with its country code, or untick the box.
                        </p>
                      )}
                    </div>
                  )}
                  <p className="text-xs text-[#8a8a8a] mt-3 leading-relaxed">
                    Your tickets don't depend on these. See how your details are used in our{' '}
                    <a href="/privacy" target="_blank" rel="noopener" className="underline underline-offset-2 hover:text-black">privacy policy</a>.
                  </p>
                </fieldset>
              )}

              <div className="mt-8">
                <label className="flex items-start gap-3 text-sm cursor-pointer">
                  <input
                    id="checkout-terms"
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={(e) => {
                      setAcceptedTerms(e.target.checked);
                      if (e.target.checked) setTermsError(false);
                    }}
                    aria-invalid={termsError}
                    aria-describedby={termsError ? 'checkout-terms-error' : undefined}
                    className="mt-0.5 w-4 h-4 accent-black shrink-0 cursor-pointer"
                  />
                  <span className="leading-relaxed">
                    I accept the{' '}
                    <a href="/terms-of-use" target="_blank" rel="noopener" className="font-bold underline underline-offset-2 hover:opacity-60">terms of use</a>{' '}
                    and the{' '}
                    <a href="/refund-policies" target="_blank" rel="noopener" className="font-bold underline underline-offset-2 hover:opacity-60">refund policy</a>.
                  </span>
                </label>
                {termsError && (
                  <p id="checkout-terms-error" className="text-xs font-bold text-[#be6464] mt-2 pl-7">
                    Please tick this box to continue.
                  </p>
                )}
              </div>
            </div>

            {/* 2 · Payment */}
            <div className="mt-12" id="payment-system-container">
              <div className="flex items-baseline gap-3 border-b border-black pb-3">
                <span className="font-display font-bold text-lg">2</span>
                <h2 className="font-display font-bold text-xl">{isFree ? 'Confirm' : 'Payment'}</h2>
              </div>

              {isFree ? (
              <div className="bg-[#f7f7f7] p-6 sm:p-8 mt-8" id="free-order-gate">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Check className="w-4 h-4" /> Nothing to pay
                </h3>
                <p className="text-xs text-[#666] mt-1">
                  Your code covers the full price, so no payment is needed. Your tickets are issued straight away and emailed to you.
                </p>

                {freeError && (
                  <div className="flex items-start gap-2 bg-white border border-[#be6464] text-[#be6464] text-xs font-bold p-3 mt-5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{freeError}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleFreeOrder}
                  disabled={freeSubmitting}
                  className="w-full mt-6 bg-black text-white py-4 font-bold text-sm cursor-pointer hover:bg-neutral-800 transition-colors flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-wait"
                >
                  {freeSubmitting
                    ? <><Loader2 className="w-4 h-4 animate-spin" /> Getting your tickets…</>
                    : <><Check className="w-4 h-4" /> Get free tickets</>}
                </button>
              </div>
              ) : (
              <>
              {/* Method picker */}
              <div role="radiogroup" aria-label="Payment method" className={`grid grid-cols-1 ${methods.length > 1 ? 'sm:grid-cols-2' : ''} gap-3 mt-8`}>
                {methods.map(({ id, title, note }) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={paymentMethod === id}
                    onClick={() => setPaymentMethod(id)}
                    className={`group flex items-center gap-3.5 border p-4 text-left cursor-pointer transition-colors ${
                      paymentMethod === id ? 'border-black' : 'border-[#e4e4e4] hover:border-black'
                    }`}
                  >
                    <span
                      className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                        paymentMethod === id ? 'border-black bg-black' : 'border-[#c4c4c4] group-hover:border-black'
                      }`}
                    >
                      {paymentMethod === id && <span className="w-2 h-2 rounded-full bg-[#ffed00]" />}
                    </span>
                    <div className="min-w-0">
                      <span className="font-bold text-sm block">{title}</span>
                      <span className="text-xs text-[#666]">{note}</span>
                    </div>
                  </button>
                ))}
              </div>

              {paymentMethod === 'card' ? (
              <div className="bg-[#f7f7f7] p-6 sm:p-8 mt-6" id="stripe-checkout-gate">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-bold flex items-center gap-2">
                      <span className="text-[#635bff] font-black lowercase tracking-tight">stripe</span> Checkout
                    </h3>
                    <p className="text-xs text-[#666] mt-1">
                      Card payments are completed on Stripe's own secure page — you'll return here automatically once you've paid.
                    </p>
                  </div>
                  <Lock className="w-5 h-5 text-[#8a8a8a] shrink-0" />
                </div>

                {belowMinimum && (
                  <div id="checkout-minimum-note" className="flex items-start gap-2 bg-white border border-[#b45309] text-[#b45309] text-xs font-bold p-3 mt-5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      After the discount your total is below {minimumLabel}, the smallest card payment we can take. Add a ticket or use a different code.
                    </span>
                  </div>
                )}

                {payError && (
                  <div className="flex items-start gap-2 bg-white border border-[#be6464] text-[#be6464] text-xs font-bold p-3 mt-5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{payError}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleStartStripeCheckout}
                  disabled={belowMinimum}
                  className="disabled:opacity-40 disabled:cursor-not-allowed w-full mt-6 bg-black text-white py-4 font-bold text-sm cursor-pointer hover:bg-neutral-800 transition-colors flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4" /> Continue to Stripe — pay {formatMoney(totals.total)}
                </button>

                {/* Most declines can be fixed by the buyer, so say how here. */}
                <div className="flex items-start gap-2.5 bg-white border border-[#e4e4e4] p-3.5 mt-4 text-xs text-[#666] leading-relaxed">
                  <CreditCard className="w-4 h-4 shrink-0 mt-0.5 text-black" />
                  <p>
                    <span className="font-bold text-black">Card declined?</span>{' '}
                    {poundsOnly ? (
                      <>Turn on online payments in your banking app, or try another card.</>
                    ) : (
                      <>
                        Turn on international e-commerce payments in your banking app, try a credit card, or{' '}
                        <button
                          type="button"
                          onClick={() => setPaymentMethod('easypaisa')}
                          className="font-bold text-black underline underline-offset-2 cursor-pointer hover:opacity-60 transition-opacity"
                        >
                          use another payment method
                        </button>.
                      </>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e4e4e4] mt-6 pt-5 text-xs text-[#8a8a8a]">
                  <span className="flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" /> 256-bit SSL encryption
                  </span>
                  <span>PCI-DSS compliant</span>
                </div>
              </div>
              ) : (
              <div className="bg-[#f7f7f7] p-6 sm:p-8 mt-6" id="easypaisa-gate">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-bold flex items-center gap-2">
                      <span className="text-[#1f9a3f] font-black lowercase tracking-tight">easypaisa</span> Direct transfer
                    </h3>
                    <p className="text-xs text-[#666] mt-1">
                      Send the order total from your Easypaisa account, then upload your receipt — we verify every transfer personally.
                    </p>
                  </div>
                  <Smartphone className="w-5 h-5 text-[#8a8a8a] shrink-0" />
                </div>

                {/* The two figures the buyer types into the Easypaisa app */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-[#e4e4e4] border border-[#e4e4e4] mt-6">
                  {([
                    ['amount', 'Amount to send', easypaisaAmount, easypaisaAmount.replace(/\D/g, '')],
                    ['account', 'Easypaisa account', EASYPAISA_ACCOUNT_DISPLAY, EASYPAISA_ACCOUNT],
                  ] as const).map(([key, label, shown, raw]) => (
                    <div key={key} className="bg-white p-5">
                      <span className={`${overline} text-[#666]`}>{label}</span>
                      <div className="flex items-center justify-between gap-3 mt-2">
                        <span className="font-display font-bold text-xl sm:text-2xl whitespace-nowrap">{shown}</span>
                        <button
                          type="button"
                          onClick={() => copyValue(key, raw)}
                          aria-label={`Copy ${label.toLowerCase()}`}
                          className="flex items-center gap-1.5 border border-black px-2.5 py-1.5 text-xs font-bold cursor-pointer hover:bg-[#f7f7f7] transition-colors shrink-0"
                        >
                          {copied === key ? <><Check className="w-3.5 h-3.5" /> Copied</> : <><Copy className="w-3.5 h-3.5" /> Copy</>}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                {paymentRegion !== 'PK' && (
                  <p className="text-xs text-[#666] mt-3">
                    Easypaisa transfers are made in Pakistani Rupees — {easypaisaAmount} is your order total of {formatMoney(totals.total)}.
                  </p>
                )}

                <ol className="mt-6 space-y-3 text-sm">
                  {[
                    <>Send exactly <span className="font-bold">{easypaisaAmount}</span> to <span className="font-bold">{EASYPAISA_ACCOUNT_DISPLAY}</span> from your Easypaisa app.</>,
                    <>Take a screenshot of the payment confirmation screen.</>,
                    <>Add your phone number, upload the screenshot below and submit.</>,
                  ].map((step, i) => (
                    <li key={i} className="flex gap-3">
                      <span className="w-6 h-6 rounded-full bg-black text-white text-xs font-bold flex items-center justify-center shrink-0">{i + 1}</span>
                      <span className="pt-0.5">{step}</span>
                    </li>
                  ))}
                </ol>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-6 mt-8">
                  <div>
                    <label htmlFor="checkout-phone-input" className={`${overline} text-[#666] block mb-2`}>Phone number</label>
                    <input
                      id="checkout-phone-input"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="03XX XXXXXXX"
                      className="w-full bg-transparent px-0 py-3 text-base text-black placeholder-[#8a8a8a]"
                    />
                  </div>
                  <div>
                    <span className={`${overline} text-[#666] block mb-2`}>Payment screenshot</span>
                    <label
                      id="checkout-screenshot-drop"
                      tabIndex={-1}
                      className="flex items-center gap-3.5 border border-dashed border-[#c4c4c4] bg-white p-3 cursor-pointer hover:border-black focus-within:border-black focus-within:border-solid transition-colors"
                    >
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleScreenshotChange}
                        className="sr-only"
                      />
                      {screenshot ? (
                        <img src={screenshot.previewUrl} alt="Your payment screenshot" className="w-12 h-12 object-cover border border-[#e4e4e4] shrink-0" />
                      ) : (
                        <span className="w-12 h-12 bg-[#f7f7f7] flex items-center justify-center shrink-0">
                          {preparingShot ? <Loader2 className="w-5 h-5 animate-spin" /> : <ImageUp className="w-5 h-5" />}
                        </span>
                      )}
                      <span className="min-w-0">
                        <span className="font-bold text-sm block truncate">
                          {preparingShot ? 'Preparing image…' : screenshot ? screenshotName : 'Upload screenshot'}
                        </span>
                        <span className="text-xs text-[#666]">{screenshot ? 'Tap to replace' : 'JPG or PNG of your receipt'}</span>
                      </span>
                    </label>
                  </div>
                </div>

                {epError && (
                  <div className="flex items-start gap-2 bg-white border border-[#be6464] text-[#be6464] text-xs font-bold p-3 mt-6">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{epError}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleSubmitEasypaisa}
                  disabled={epSubmitting || preparingShot}
                  className="w-full mt-6 bg-black text-white py-4 font-bold text-sm cursor-pointer hover:bg-neutral-800 transition-colors flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-wait"
                >
                  {epSubmitting
                    ? <><Loader2 className="w-4 h-4 animate-spin" /> Submitting…</>
                    : <><Check className="w-4 h-4" /> I've paid — submit for verification</>}
                </button>

                <p className="text-xs text-[#8a8a8a] border-t border-[#e4e4e4] mt-6 pt-5 leading-relaxed">
                  Your name, phone, email, ticket category and number of tickets are sent with your screenshot.
                  Once we've received your payment, we'll email your ticket confirmation{emailAddress ? <> to <span className="text-black break-all">{emailAddress}</span></> : ''}.
                </p>
              </div>
              )}
              </>
              )}
            </div>
          </div>

          {/* RIGHT — order summary rail */}
          <div className="lg:col-span-5 lg:sticky lg:top-20 lg:self-start">
            <div className="relative">
            <GlowField tone="light" className="-inset-6" />
            <div className="border border-black jz-above bg-white/75 backdrop-blur-xl">

              <SaleBanner eventId={event.id} />

              {/* Event strip */}
              <div className="p-6 border-b border-[#f2f2f2]">
                <span className={`${overline} text-[#666]`}>Your order</span>
                <div className="flex gap-4 mt-4">
                  <div className="w-20 h-20 overflow-hidden bg-[#f7f7f7] shrink-0">
                    <img
                      src={event.image}
                      alt={event.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-display font-bold text-lg leading-tight truncate">{event.title}</h4>
                    <div className="space-y-1 mt-2 text-sm text-[#666]">
                      <span className="flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 shrink-0" /><span className="truncate">{event.location}</span></span>
                      <span className="flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5 shrink-0" />{event.fullDate || `${event.date}, ${event.year || '2026'}`}</span>
                      <span className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5 shrink-0" />{event.time}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Tier rows */}
              <div className="p-6 border-b border-[#f2f2f2]">
                <span className={`${overline} text-[#666] block mb-1`}>Ticket type</span>
                {availableTiers.filter((t) => !seated || t.tier === ticketTier).map((option) => {
                  const { tier, name, price, groupSize } = option;
                  // This buyer's own seats can be the last ones.
                  const st = seated ? { ended: false, soldOut: false, left: null, open: true } : tierState(option, avail);
                  const label = st.ended ? 'Sales ended' : st.soldOut ? 'Sold out' : st.left !== null && st.left <= 10 ? `Only ${st.left} left` : '';
                  return (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => st.open && setTicketTier(tier)}
                    disabled={!st.open}
                    className={`w-full flex items-center justify-between py-4 border-b border-[#f2f2f2] last:border-b-0 text-left group ${st.open ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                          ticketTier === tier ? 'border-black bg-black' : 'border-[#c4c4c4] group-hover:border-black'
                        }`}
                      >
                        {ticketTier === tier && <span className="w-2 h-2 rounded-full bg-[#ffed00]" />}
                      </span>
                      <div className="min-w-0">
                        <span className="font-bold text-sm block">{name}</span>
                        {!!groupSize && <span className="text-xs text-[#666] block">Number of people: {groupSize}</span>}
                      </div>
                    </div>
                    <span className="text-right shrink-0 pl-3">
                      {discount.sale && <span className="text-xs text-[#8a8a8a] line-through block">{formatMoney(price)}</span>}
                      <span className="font-display font-bold text-base block">{formatMoney(salePrice(event.id, option))}</span>
                      {label && <span className={`${overline} block mt-0.5 ${st.open ? 'text-[#b45309]' : 'text-[#8a8a8a]'}`}>{label}</span>}
                    </span>
                  </button>
                  );
                })}
              </div>

              {/* Seats, or the number of tickets */}
              {seated ? (
              <div className="p-6 border-b border-[#f2f2f2] outline-none" id="checkout-seats" tabIndex={-1}>
                <div className="flex items-start justify-between gap-4 text-sm">
                  <div className="min-w-0">
                    <span className="font-bold block">{ticketCount} {ticketCount === 1 ? 'ticket' : 'tickets'}</span>
                    {seatHold.label && <span className="block mt-0.5">{seatHold.label}</span>}
                  </div>
                  <button type="button" onClick={onChangeSeats || onBack} className="underline underline-offset-2 text-[#666] hover:text-black shrink-0 cursor-pointer">Change</button>
                </div>
                {seatHold.state === 'loading' && <p className="text-sm text-[#666] mt-3 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Keeping your seats…</p>}
                {seatHold.state === 'ok' && seatHold.timeLeft && <p className="text-sm text-[#666] mt-3">Kept for you for <span className="font-bold text-black tabular-nums">{seatHold.timeLeft}</span></p>}
                {seatHold.state === 'expired' && (
                  <div className="mt-3 text-sm">
                    <p className="font-bold text-[#be6464]">Your time ran out, so these seats may go to someone else.</p>
                    <button type="button" onClick={seatHold.retry} className="mt-3 bg-black text-white px-5 py-3 font-bold cursor-pointer hover:bg-neutral-800">Keep these seats</button>
                  </div>
                )}
                {seatHold.state === 'failed' && (
                  <div className="mt-3 text-sm">
                    <p className="font-bold text-[#be6464]">{seatHold.error}</p>
                    <button type="button" onClick={onChangeSeats || onBack} className="mt-3 bg-black text-white px-5 py-3 font-bold cursor-pointer hover:bg-neutral-800">Choose seats</button>
                  </div>
                )}
              </div>
              ) : (
              <div className="p-6 border-b border-[#f2f2f2] flex items-center justify-between">
                <div>
                  <span className="font-bold text-sm block">Tickets</span>
                </div>
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={() => setTicketCount(Math.max(1, ticketCount - 1))}
                    className="w-10 h-10 border border-black flex items-center justify-center cursor-pointer hover:bg-[#f7f7f7] transition-colors"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="font-display font-bold text-xl min-w-[24px] text-center">{ticketCount}</span>
                  <button
                    type="button"
                    onClick={() => setTicketCount(Math.min(maxQty, ticketCount + 1))}
                    disabled={ticketCount >= maxQty}
                    className="w-10 h-10 border border-black flex items-center justify-center cursor-pointer hover:bg-[#f7f7f7] transition-colors disabled:opacity-30"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
              )}

              {/* Promo */}
              <div className="p-6 border-b border-[#f2f2f2]">
                <label className={`${overline} text-[#666] block mb-2`}>Promo code</label>
                <div className="flex gap-3">
                  <input
                    id="checkout-promo-input"
                    type="text"
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value)}
                    placeholder="Enter code"
                    className="flex-1 bg-white px-0 py-2.5 text-sm text-black placeholder-[#8a8a8a]"
                  />
                  <button
                    type="button"
                    onClick={handleApplyPromo}
                    disabled={promoChecking || !promoCode.trim()}
                    className="bg-black text-white text-sm font-bold px-5 cursor-pointer hover:bg-neutral-800 transition-colors disabled:opacity-40"
                  >
                    {promoChecking ? 'Checking…' : 'Apply'}
                  </button>
                </div>
                {discount.usesCode && (
                  <span className="flex items-center gap-1.5 text-sm font-bold mt-3">
                    <Check className="w-4 h-4" /> {discount.codeLabel} applied
                  </span>
                )}
                {promoNote && (
                  <span className="block text-sm text-[#666] mt-3">{promoNote}</span>
                )}
                {promoError && (
                  <span className="block text-sm text-[#be6464] mt-3">{promoError}</span>
                )}
                {promoLimit && (
                  <span className="block text-sm font-bold text-[#be6464] mt-3">{promoLimit}</span>
                )}
              </div>

              {/* Totals */}
              <div className="p-6">
                <div className="space-y-2.5 text-sm">
                  <div className="flex justify-between text-[#666]">
                    <span>Subtotal</span>
                    <span>{formatMoney(totals.subtotal)}</span>
                  </div>
                  {discountRate > 0 && (
                    <div className="flex justify-between text-[#666]">
                      <span>{discount.usesCode ? `Discount (${discount.codeShort})` : 'Sale discount'}</span>
                      <span>−{formatMoney(totals.discount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-baseline border-t border-black mt-4 pt-4">
                    <span className="font-display font-bold text-lg">Total</span>
                    <span className="font-display font-bold text-2xl">{formatMoney(totals.total)}</span>
                  </div>
                </div>

                {/* Primary CTA — the page's single yellow moment */}
                <button
                  type="button"
                  onClick={isFree ? handleFreeOrder : paymentMethod === 'card' ? handleStartStripeCheckout : handleSubmitEasypaisa}
                  disabled={freeSubmitting || epSubmitting || preparingShot || !seatsReady}
                  className="jz-cta w-full bg-[#ffed00] text-black py-4 mt-6 font-bold text-sm cursor-pointer hover:bg-[#e6d200] transition-colors disabled:opacity-60 disabled:cursor-wait flex items-center justify-center gap-2"
                >
                  {isFree ? <Check className="w-4 h-4 jz-cta-icon" /> : <Lock className="w-4 h-4 jz-cta-icon" />}
                  {isFree
                    ? freeSubmitting ? 'Getting your tickets…' : 'Get free tickets'
                    : paymentMethod === 'card' ? 'Continue to secure payment' : epSubmitting ? 'Submitting…' : 'Submit Easypaisa payment'}
                </button>
                {paymentMethod === 'easypaisa' && !isFree && (
                  <p className="text-xs text-[#666] text-center mt-3">
                    Send {easypaisaAmount} to Easypaisa {EASYPAISA_ACCOUNT_DISPLAY}, then submit your screenshot.
                  </p>
                )}

                <p className="text-xs text-[#8a8a8a] text-center mt-4 leading-relaxed">
                  Free cancellation within 24 hours of booking, as set out in our{' '}
                  <a href="/refund-policies" target="_blank" rel="noopener" className="underline underline-offset-2 hover:text-black">refund policy</a>.
                </p>
              </div>
            </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
