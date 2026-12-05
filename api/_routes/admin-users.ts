// The .js extension is required: this repo is ESM ("type": "module") and
// Vercel compiles each TS file separately, so Node needs the exact path.
import { HttpError, verifyAdmin } from '../_lib/adminAuth.js';
import { createAuthUser, deleteAuthUser, listAuthUsers, serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { createDocuments } from '../_lib/firestoreAdmin.js';

// Vercel serverless function: POST /api/admin-users
// Body: { idToken }                                   → list sign-in accounts
//     | { idToken, action: 'create', name, email, password, role }
// Admin-only.
// - List: every sign-in account's email and sign-in method from Firebase
//   Authentication, so the admin portal can show emails for Google /
//   Facebook accounts whose profiles were saved without one. Answers
//   { configured: false } until FIREBASE_SERVICE_ACCOUNT is set.
// - Create: a new email + password account with the 'admin' or 'user' role
//   and its users/<uid> profile. Door staff have their own route
//   (door-staff.ts); organisers and artists sign up and are approved.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CREATABLE_ROLES = new Set(['admin', 'user']);

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};

    if (body.action === 'create') {
      const admin = await verifyAdmin(typeof body.idToken === 'string' ? body.idToken : '', 'Only admins can add users.');
      const sa = serviceAccountFromEnv(process.env);
      if (!sa) throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not set on the server, so accounts can’t be created.', 500);

      const name = String(body.name || '').trim().slice(0, 80);
      const email = String(body.email || '').trim().toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      const role = String(body.role || 'admin');
      if (!name) throw new HttpError('Enter the person’s name.');
      if (!EMAIL_RE.test(email) || email.length > 128) throw new HttpError('Enter a valid email address.');
      if (password.length < 8) throw new HttpError('The password needs at least 8 characters.');
      if (password.length > 128) throw new HttpError('That password is too long.');
      if (!CREATABLE_ROLES.has(role)) throw new HttpError('Choose Admin or Customer.');

      let uid: string;
      try {
        uid = await createAuthUser(sa, email, password, name);
      } catch (err) {
        if (err instanceof HttpError && err.status === 409) {
          throw new HttpError('This email already has a Jazba account. Find it in the list below and change its role to Admin.', 409);
        }
        throw err;
      }
      try {
        await createDocuments(sa, [
          { path: `users/${uid}`, data: { uid, email, name, phone: '', role, status: 'active', createdAt: new Date().toISOString() } },
        ]);
      } catch (err) {
        // No half-made accounts: without its profile the login has no role.
        await deleteAuthUser(sa, uid).catch(() => undefined);
        console.error('admin-users: profile not saved:', (err as Error)?.message || err);
        throw new HttpError('Could not save the new account. Try again.', 502);
      }
      console.log(`Account ${email} (role ${role}) created by ${admin.email}.`);
      res.status(200).json({ ok: true, uid, email, name, role });
      return;
    }

    await verifyAdmin(typeof body.idToken === 'string' ? body.idToken : '', 'Only admins can see accounts.');
    const sa = serviceAccountFromEnv(process.env);
    if (!sa) {
      res.status(200).json({ configured: false, users: [] });
      return;
    }
    const users = await listAuthUsers(sa);
    res.status(200).json({ configured: true, users });
  } catch (err: any) {
    console.error('admin-users failed:', err?.message || err);
    res.status(err instanceof HttpError ? err.status : 502).json({
      error: err instanceof HttpError ? err.message : 'Could not update accounts right now.',
    });
  }
}
