// Site-wide settings the team can change without a new release
// (admin → Marketing): visitor statistics ids and the Google Wallet issuer.
// They are public ids, not secrets.
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { getDocument, patchDocument } from './firestoreAdmin.js';
import { HttpError } from './adminAuth.js';

export interface SiteConfig {
  /** Google Analytics 4 measurement id, e.g. G-AB12CD34EF. */
  ga4: string;
  /** Meta (Facebook) Pixel id: digits. */
  metaPixel: string;
  /** Google Wallet issuer id: digits. */
  walletIssuer: string;
}

/** Jazba Tickets' own Google Analytics property. Used until the team saves
 *  something else in admin → Marketing; saving an empty box turns it off. */
const DEFAULT_GA4 = 'G-4MH72C0PG0';

const RULES: Record<keyof SiteConfig, { re: RegExp; problem: string }> = {
  ga4: { re: /^G-[A-Z0-9]{4,20}$/, problem: 'The Google Analytics id looks like G-AB12CD34EF.' },
  metaPixel: { re: /^\d{8,20}$/, problem: 'The Meta Pixel id is a number of about 15 digits.' },
  walletIssuer: { re: /^\d{5,25}$/, problem: 'The Google Wallet issuer id is a number.' },
};

/** Only ids that look right get through: they end up in script addresses. */
export function cleanConfig(doc: Record<string, any> | null, strict = false): SiteConfig {
  const out = { ga4: '', metaPixel: '', walletIssuer: '' };
  for (const k of Object.keys(RULES) as (keyof SiteConfig)[]) {
    const v = String(doc?.[k] || '').trim();
    const value = k === 'ga4' ? v.toUpperCase() : v;
    if (value && !RULES[k].re.test(value)) {
      if (strict) throw new HttpError(RULES[k].problem);
      continue;
    }
    out[k] = value;
  }
  return out;
}

export const withDefaults = (doc: Record<string, any> | null): SiteConfig => cleanConfig({ ga4: DEFAULT_GA4, ...doc });

export async function readSiteConfig(sa: ServiceAccount | null): Promise<SiteConfig> {
  return withDefaults(await getDocument(sa, 'settings/site'));
}

export async function saveSiteConfig(sa: ServiceAccount | null, body: any, by: string): Promise<SiteConfig> {
  const config = cleanConfig(body, true);
  await patchDocument(sa, 'settings/site', { ...config, updatedAt: new Date().toISOString(), updatedBy: by });
  return config;
}
