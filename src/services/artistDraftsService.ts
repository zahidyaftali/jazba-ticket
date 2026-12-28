// Admin portal → POST /api/admin-artist-drafts (api/_routes/admin-artist-drafts.ts):
// artists not on the site yet, with private contact details.
import { auth } from '../firebase';
import type { ArtistProfile } from './backendService';

export interface ArtistContact {
  email: string;
  phone: string;
  notes: string;
}

export interface ArtistDraft {
  id: string;
  profile: Omit<ArtistProfile, 'id' | 'userId'>;
  contact: ArtistContact;
  updatedAt: string;
  /** '' until published; the draft then stays as the private contact record. */
  publishedAt: string;
}

async function call(action: string, input: Record<string, unknown> = {}): Promise<ArtistDraft[]> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Your admin session has expired — please sign in again.');
  const res = await fetch('/api/admin-artist-drafts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, idToken, action }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !Array.isArray(data.drafts)) throw new Error(data.error || 'Could not reach the artist drafts.');
  return data.drafts;
}

export const fetchArtistDrafts = () => call('list');
export const saveArtistDraft = (input: { id?: string; profile: ArtistDraft['profile']; contact: ArtistContact }) => call('save', input);
export const publishArtistDraft = (id: string) => call('publish', { id });
export const deleteArtistDraft = (id: string) => call('delete', { id });
