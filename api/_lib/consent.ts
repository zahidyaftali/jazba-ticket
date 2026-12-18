// Marketing consent given at checkout, for the event's organiser only. The
// boxes are optional and start unticked; buying a ticket is never consent
// by itself. What's kept is the evidence an organiser needs under UK GDPR
// and PECR: which channels, the exact wording shown, its version and when.
// Shared by the card checkout (stored on the Stripe session, then on the
// booking), the free-order route and the organiser's exports.

/** Bump when the wording below changes, so older consents stay traceable. */
export const CONSENT_VERSION = 'organiser-marketing-v1';

/** The wording shown at checkout, with the organiser's name filled in. Must
 *  match the checkout page (src/components/CheckoutPage.tsx). */
export function consentWording(organizerName: string): { email: string; whatsapp: string } {
  const who = organizerName.trim() || 'the organiser';
  return {
    email: `Email me about future events and offers from ${who}. I can unsubscribe at any time.`,
    whatsapp: `Send me WhatsApp messages about future events from ${who}. I can opt out at any time.`,
  };
}

export interface MarketingConsent {
  /** The organiser the consent is for (their account id). */
  organizerId: string;
  organizerName: string;
  email: boolean;
  whatsapp: boolean;
  /** For WhatsApp: the number given. */
  phone: string;
  /** The exact sentences the buyer ticked. */
  wording: string;
  version: string;
  at: string;
}

const PHONE_RE = /^\+?[\d\s()-]{7,20}$/;

/** The consent sent with an order, checked; null when nothing was ticked or
 *  the event has no organiser to give consent to. The organiser's name comes
 *  from the event as the server read it, never from the browser. */
export function readConsent(raw: any, organizerId: string, organizerName: string, now = new Date()): MarketingConsent | null {
  if (!organizerId || !raw || typeof raw !== 'object') return null;
  const email = raw.email === true;
  const phone = typeof raw.phone === 'string' ? raw.phone.trim().slice(0, 30) : '';
  const whatsapp = raw.whatsapp === true && PHONE_RE.test(phone) && phone.replace(/\D/g, '').length >= 7;
  if (!email && !whatsapp) return null;
  organizerName = organizerName.trim().slice(0, 120);
  const words = consentWording(organizerName);
  return {
    organizerId,
    organizerName,
    email,
    whatsapp,
    phone: whatsapp ? phone : '',
    wording: [email ? words.email : '', whatsapp ? words.whatsapp : ''].filter(Boolean).join(' '),
    version: CONSENT_VERSION,
    at: now.toISOString(),
  };
}

/** Consent as Stripe session metadata (values are strings, 500 chars max). */
export function consentToMetadata(c: MarketingConsent | null): Record<string, string> {
  if (!c) return {};
  return {
    mkt_email: c.email ? '1' : '',
    mkt_whatsapp: c.whatsapp ? '1' : '',
    mkt_phone: c.phone,
    mkt_org: c.organizerId,
    mkt_org_name: c.organizerName.slice(0, 120),
    mkt_version: c.version,
    mkt_at: c.at,
  };
}

/** Consent back from Stripe session metadata (see consentToMetadata). */
export function consentFromMetadata(m: Record<string, string | undefined>): MarketingConsent | null {
  const email = m.mkt_email === '1';
  const whatsapp = m.mkt_whatsapp === '1';
  if ((!email && !whatsapp) || !m.mkt_org) return null;
  const organizerName = m.mkt_org_name || '';
  const words = consentWording(organizerName);
  return {
    organizerId: m.mkt_org,
    organizerName,
    email,
    whatsapp,
    phone: whatsapp ? m.mkt_phone || '' : '',
    wording: [email ? words.email : '', whatsapp ? words.whatsapp : ''].filter(Boolean).join(' '),
    version: m.mkt_version || CONSENT_VERSION,
    at: m.mkt_at || '',
  };
}
