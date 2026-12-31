// "Add to Google Wallet": a signed link that saves the ticket in the buyer's
// Google Wallet. Only offered once the team has a Google Wallet issuer
// account and has entered its id (admin → Marketing); the same service
// account then has to be added as a user of that issuer account.
import { createSign } from 'node:crypto';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { clockTime, parseDay, placeTimeZone, zoneOffset } from './eventDay.js';

const text = (value: string) => ({ defaultValue: { language: 'en-GB', value } });
const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64url');

export interface WalletTicket {
  code: string;
  eventId: string;
  eventTitle: string;
  date: string;
  time: string;
  venue: string;
  holderName: string;
  tierName: string;
  seat: string;
}

export function googleWalletUrl(sa: ServiceAccount, issuerId: string, t: WalletTicket, nowSec = Math.floor(Date.now() / 1000)): string {
  if (!/^\d{5,25}$/.test(issuerId)) return '';
  const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 90);
  const day = parseDay(t.date);
  const clock = clockTime(t.time);
  const classId = `${issuerId}.event_${safe(t.eventId)}`;
  const payload = {
    iss: sa.client_email,
    aud: 'google',
    typ: 'savetowallet',
    iat: nowSec,
    origins: ['https://jazbatickets.com'],
    payload: {
      eventTicketClasses: [
        {
          id: classId,
          issuerName: 'Jazba Tickets',
          reviewStatus: 'UNDER_REVIEW',
          eventName: text(t.eventTitle.slice(0, 100)),
          ...(t.venue ? { venue: { name: text(t.venue.split(',')[0].slice(0, 80)), address: text(t.venue.slice(0, 160)) } } : {}),
          ...(day ? { dateTime: { start: `${day}T${clock || '00:00'}:00${zoneOffset(day, placeTimeZone(t.venue))}` } } : {}),
        },
      ],
      eventTicketObjects: [
        {
          id: `${issuerId}.ticket_${safe(t.code)}`,
          classId,
          state: 'ACTIVE',
          ticketHolderName: t.holderName.slice(0, 80),
          ticketNumber: t.code,
          ticketType: text(t.tierName.slice(0, 80)),
          ...(t.seat ? { seatInfo: { seat: text(t.seat.slice(0, 80)) } } : {}),
          barcode: { type: 'QR_CODE', value: t.code, alternateText: t.code },
          hexBackgroundColor: '#000000',
        },
      ],
    },
  };
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64(JSON.stringify(payload));
  const signer = createSign('RSA-SHA256');
  signer.update(`${head}.${body}`);
  return `https://pay.google.com/gp/v/save/${head}.${body}.${b64(signer.sign(sa.private_key))}`;
}
