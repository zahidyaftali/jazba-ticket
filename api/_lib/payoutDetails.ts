// Where Jazba pays an organiser. Bank details are the thing a fraudster
// most wants to change, so they are saved only through the server:
// checked (sort code, account number, IBAN checksum), recorded in the
// activity log, and every change emails the organiser (in case it wasn't
// them) and info@ (to confirm it by phone before the next payout). A
// change marks the details unverified until an admin confirms them.
import { HttpError, type Account } from './adminAuth.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { getDocument, patchDocument, queryDocuments, type DocData } from './firestoreAdmin.js';
import { sendEmail, type MailConfig } from './sendEmail.js';
import { ADMIN_INBOX, SITE, layout, organizerRecipients, para, row } from './organizerEmails.js';
import { logActivity } from './activityLog.js';

export const PAYOUT_METHODS = ['uk', 'iban', 'pk', 'other'] as const;
export type PayoutMethod = (typeof PAYOUT_METHODS)[number];

export interface PayoutDetails {
  method: PayoutMethod;
  accountName: string;
  bankName: string;
  sortCode: string;
  accountNumber: string;
  iban: string;
  bic: string;
  notes: string;
}

const METHOD_LABEL: Record<PayoutMethod, string> = {
  uk: 'UK bank account',
  iban: 'IBAN',
  pk: 'Pakistan bank (IBAN)',
  other: 'Other',
};

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

/** ISO 13616 check: move the first four characters to the end, turn
 *  letters into numbers (A=10 … Z=35), and the result mod 97 must be 1. */
export function ibanValid(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  if (iban.startsWith('PK') && iban.length !== 24) return false;
  if (iban.startsWith('GB') && iban.length !== 22) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const n = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of n) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

/** The details as typed, checked and tidied; throws a message to show. */
export function cleanPayout(raw: any): PayoutDetails {
  const method = PAYOUT_METHODS.includes(raw?.method) ? (raw.method as PayoutMethod) : null;
  if (!method) throw new HttpError('Choose how you’d like to be paid.');
  const p: PayoutDetails = {
    method,
    accountName: text(raw.accountName, 120),
    bankName: text(raw.bankName, 120),
    sortCode: '',
    accountNumber: '',
    iban: '',
    bic: '',
    notes: typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 500) : '',
  };
  if (!p.accountName) throw new HttpError('Add the name on the account.');
  if (method === 'uk') {
    const sort = text(raw.sortCode, 20).replace(/[\s-]/g, '');
    const acc = text(raw.accountNumber, 20).replace(/\s/g, '');
    if (!/^\d{6}$/.test(sort)) throw new HttpError('A UK sort code has 6 digits, like 12-34-56.');
    if (!/^\d{8}$/.test(acc)) throw new HttpError('A UK account number has 8 digits.');
    p.sortCode = `${sort.slice(0, 2)}-${sort.slice(2, 4)}-${sort.slice(4)}`;
    p.accountNumber = acc;
  } else if (method === 'iban' || method === 'pk') {
    const iban = text(raw.iban, 50).replace(/\s/g, '').toUpperCase();
    if (method === 'pk' && !iban.startsWith('PK')) throw new HttpError('A Pakistan IBAN starts with PK.');
    if (!ibanValid(iban)) throw new HttpError('That IBAN doesn’t look right — please check it against your bank statement.');
    p.iban = iban;
    const bic = text(raw.bic, 20).replace(/\s/g, '').toUpperCase();
    if (bic && !/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) throw new HttpError('A BIC / SWIFT code has 8 or 11 letters and numbers.');
    p.bic = bic;
  } else if (!p.notes) {
    throw new HttpError('Tell us how you’d like to be paid.');
  }
  return p;
}

/** Enough to recognise an account in an email, never enough to use it. */
export function maskPayout(p: Partial<PayoutDetails> | null | undefined): string {
  if (!p || !p.method) return 'None';
  const last = (s = '', n = 4) => (s.length > n ? `••••${s.slice(-n)}` : s ? '••••' : '');
  const parts = [METHOD_LABEL[p.method as PayoutMethod] || p.method, p.accountName || ''];
  if (p.method === 'uk') parts.push(p.sortCode ? `sort code ${p.sortCode.slice(0, 2)}-••-••` : '', p.accountNumber ? `account ${last(p.accountNumber)}` : '');
  if (p.method === 'iban' || p.method === 'pk') parts.push(p.iban ? `IBAN ${p.iban.slice(0, 2)}${last(p.iban)}` : '');
  if (p.bankName) parts.push(p.bankName);
  return parts.filter(Boolean).join(' · ');
}

/** The organiser's profile and where their private details live. The
 *  portal knows an organiser by their login (uid); a profile an admin made
 *  first and gave a login later has its own id, which the details use. */
export async function resolveOrganizer(sa: ServiceAccount, id: string): Promise<{ privId: string; org: DocData | null }> {
  const direct = await getDocument(sa, `organizers/${id}`);
  if (direct) return { privId: direct.id, org: direct };
  const [byLogin] = await queryDocuments(sa, 'organizers', [{ field: 'userId', op: 'EQUAL', value: id }]);
  return { privId: byLogin?.id || id, org: byLogin || null };
}

const FIELDS: (keyof PayoutDetails)[] = ['method', 'accountName', 'bankName', 'sortCode', 'accountNumber', 'iban', 'bic', 'notes'];
const same = (a: Partial<PayoutDetails> | null | undefined, b: PayoutDetails) =>
  !!a && FIELDS.every((k) => String(a[k] ?? '') === String(b[k] ?? ''));

export async function savePayoutDetails(
  sa: ServiceAccount,
  mail: MailConfig | null,
  account: Account,
  organizerId: string,
  raw: any,
): Promise<{ changed: boolean; payoutChangedAt: string; verified: boolean }> {
  const next = cleanPayout(raw);
  const { privId, org } = await resolveOrganizer(sa, organizerId);
  const priv = (await getDocument(sa, `organizerPrivate/${privId}`)) || null;
  const before: Partial<PayoutDetails> | null = priv?.payout && typeof priv.payout === 'object' ? priv.payout : null;
  if (same(before, next)) {
    return { changed: false, payoutChangedAt: String(priv?.payoutChangedAt || ''), verified: priv?.payoutVerified === true };
  }

  const now = new Date().toISOString();
  const by = account.email || account.uid;
  await patchDocument(sa, `organizerPrivate/${privId}`, {
    payout: next,
    payoutChangedAt: now,
    payoutChangedBy: by,
    // An admin typing them in for the organiser has confirmed them already.
    payoutVerified: account.isAdmin,
    payoutVerifiedAt: account.isAdmin ? now : '',
    payoutVerifiedBy: account.isAdmin ? by : '',
    updatedAt: now,
  });

  const orgName = String(org?.companyName || org?.name || 'Organiser');
  await logActivity(sa, {
    by,
    byUid: account.uid,
    actor: account.isAdmin ? 'admin' : 'organizer',
    action: 'payout.change',
    summary: before ? 'Changed the payout bank details' : 'Added payout bank details',
    // Logs are kept by the organiser's login, like their events.
    organizerId: String(org?.userId || organizerId),
    details: { before: maskPayout(before), after: maskPayout(next) },
  });

  if (mail) {
    const when = new Date(now).toUTCString();
    const to = org ? await organizerRecipients(sa, org).catch(() => '') : '';
    if (to) {
      await sendEmail(mail, {
        to,
        subject: before ? 'Your payout details were changed' : 'Your payout details were added',
        html: layout(
          before ? 'Your payout details were changed' : 'Your payout details were added',
          para(`The bank details we pay your ${orgName} earnings to were ${before ? 'changed' : 'added'} on ${when} by ${by}.`) +
            `<table style="border-collapse:collapse;width:100%">${row('New details', maskPayout(next))}${before ? row('Previous details', maskPayout(before)) : ''}</table>` +
            para(
              'If you made this change, there’s nothing more to do — we’ll confirm it with you by phone before your next payout. ' +
                `If it wasn’t you, email ${ADMIN_INBOX} straight away and change your password.`,
            ),
          { label: 'Open your payouts', href: `${SITE}/organizer/payouts` },
          'We send this email every time payout details change, to keep your money safe.',
        ),
        replyTo: ADMIN_INBOX,
      }).catch((err: any) => console.error('Payout change email to organiser failed:', err?.message || err));
    }
    await sendEmail(mail, {
      to: ADMIN_INBOX,
      subject: `Payout details ${before ? 'changed' : 'added'} — ${orgName}${account.isAdmin ? '' : ' — confirm by phone'}`,
      html: layout(
        `Payout details ${before ? 'changed' : 'added'}: ${orgName}`,
        (account.isAdmin
          ? para(`Entered by an admin (${by}), so they are marked as confirmed.`)
          : para(
              'Before the next payout, call the organiser on the phone number you already have for them — not one from an email — and confirm the new details. Then mark them confirmed on the organiser’s page.',
            )) +
          `<table style="border-collapse:collapse;width:100%">${[
            row('Organiser', orgName),
            row('Changed by', by),
            row('When', when),
            row('Before', maskPayout(before)),
            row('After', maskPayout(next)),
          ].join('')}</table>`,
        { label: 'Open the organiser', href: `${SITE}/admin/organizers/view/${encodeURIComponent(privId)}` },
      ),
    }).catch((err: any) => console.error('Payout change notice failed:', err?.message || err));
  }
  return { changed: true, payoutChangedAt: now, verified: account.isAdmin };
}

/** An admin confirms the details (after a call to the organiser). */
export async function verifyPayoutDetails(sa: ServiceAccount, account: Account, organizerId: string): Promise<{ verifiedAt: string }> {
  if (!account.isAdmin) throw new HttpError('Only the Jazba team can confirm payout details.', 403);
  const { privId, org } = await resolveOrganizer(sa, organizerId);
  const priv = await getDocument(sa, `organizerPrivate/${privId}`);
  if (!priv?.payout) throw new HttpError('This organiser hasn’t added payout details yet.');
  const now = new Date().toISOString();
  const by = account.email || account.uid;
  await patchDocument(sa, `organizerPrivate/${privId}`, { payoutVerified: true, payoutVerifiedAt: now, payoutVerifiedBy: by });
  await logActivity(sa, {
    by,
    byUid: account.uid,
    actor: 'admin',
    action: 'payout.verify',
    summary: 'Confirmed the payout bank details',
    organizerId: String(org?.userId || organizerId),
    details: { details: maskPayout(priv.payout) },
  });
  return { verifiedAt: now };
}
