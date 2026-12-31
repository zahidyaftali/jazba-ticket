// One order or sent ticket: view, download, send on (api/_routes/ticket.ts).
import { auth } from '../firebase';

export interface TicketView {
  id: string;
  orderId: string;
  kind: 'order' | 'ticket';
  eventId: string;
  event: { title: string; date: string; time: string; venue: string; image: string; category: string };
  tierName: string;
  holderName: string;
  quantity: number;
  seat: string;
  cancelled: boolean;
  paid: boolean;
  past: boolean;
  /** Bought without an account. */
  guest: boolean;
  passes: { id: string; seat: string; used: boolean; sentTo: { name: string; email: string } | null; problem: string }[];
  /** The order's other ticket types. */
  others: { id: string; label: string; url: string }[];
  canReview: boolean;
  reviewed: boolean;
  /** Google Wallet link, '' when not set up. */
  wallet: string;
}

async function call(action: string, id: string, k: string, extra: Record<string, unknown> = {}): Promise<Response> {
  await auth.authStateReady();
  const idToken = await auth.currentUser?.getIdToken().catch(() => '');
  let res: Response;
  try {
    res = await fetch('/api/ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...extra, action, id, k, idToken: idToken || undefined }),
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'That didn’t work. Please try again.');
  }
  return res;
}
const json = async (r: Promise<Response>) => (await r).json();

export const viewTicket = (id: string, k: string): Promise<TicketView> => json(call('view', id, k));
export const sendPass = (id: string, k: string, passId: string, name: string, email: string): Promise<{ id: string; emailed: boolean }> => json(call('transfer', id, k, { passId, name, email }));
export const takeBackPass = (id: string, k: string, passId: string): Promise<{ id: string }> => json(call('takeback', id, k, { passId }));
export const claimTicket = (id: string, k: string) => json(call('claim', id, k));
export const reviewEvent = (id: string, k: string, rating: number, text: string) => json(call('review', id, k, { rating, text }));

export async function downloadTicket(id: string, k: string): Promise<void> {
  const url = URL.createObjectURL(await (await call('pdf', id, k)).blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = `Jazba-Ticket-${id}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
