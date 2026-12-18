// The .js extension is required: this repo is ESM ("type": "module") and
// Vercel compiles each TS file separately, so Node needs the exact path.
import { ADMIN_PERMISSIONS, HttpError, verifyAdmin, verifyPermission, type AdminPermission } from '../_lib/adminAuth.js';
import { createAuthUser, deleteAuthUser, findAuthUserByEmail, listAuthUsers, resetTwoStep, serviceAccountFromEnv, setAuthEmail, setAuthPassword } from '../_lib/firebaseAuthUsers.js';
import { createDocuments, deleteDocument, getDocument, patchDocument, queryDocuments } from '../_lib/firestoreAdmin.js';
import { logActivity } from '../_lib/activityLog.js';
import { mailConfigFromEnv, sendEmail } from '../_lib/sendEmail.js';
import { ADMIN_INBOX, layout, para } from '../_lib/organizerEmails.js';

// Vercel serverless function: POST /api/admin-users. Full admins only.
// Body: { idToken }                                   → list sign-in accounts
//     | { idToken, action: 'create', name, email, password, role, permissions? }
//     | { idToken, action: 'set-access', uid, role, permissions? }
//     | { idToken, action: 'create-organizer', companyName, contactName?, email, password }
//     | { idToken, action: 'organizer-login', organizerId, email?, password? }
//     | { idToken, action: 'reset-two-step', uid }
// - List: every sign-in account's email and sign-in method from Firebase
//   Authentication, so the portal can show emails for Google / Facebook
//   accounts whose profiles were saved without one. Answers
//   { configured: false } until FIREBASE_SERVICE_ACCOUNT is set.
// - Create: a new email + password account and its users/<uid> profile.
// - Set access: change an existing account between Full admin, a limited
//   admin ('manager' + permissions) and Customer.
// Roles: 'admin' (full), 'manager' (only the listed permissions — see
// src/adminAccess.ts), 'user' (customer). Door staff have their own route
// (door-staff.ts); organisers and artists sign up and are approved.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UID_RE = /^[A-Za-z0-9]{1,128}$/;
const ACCESS_ROLES = new Set(['admin', 'manager', 'user']);
const BOOTSTRAP_ADMIN_EMAIL = 'zahidyaftali999@gmail.com';

/** The role and permissions to save, checked. A manager needs at least one area. */
function accessFrom(body: any): { role: 'admin' | 'manager' | 'user'; permissions: AdminPermission[] } {
  const role = String(body.role || '');
  if (!ACCESS_ROLES.has(role)) throw new HttpError('Choose an access level.');
  const asked = new Set(Array.isArray(body.permissions) ? body.permissions : []);
  const permissions = role === 'manager' ? ADMIN_PERMISSIONS.filter((p) => asked.has(p)) : [];
  if (role === 'manager' && permissions.length === 0) throw new HttpError('Pick at least one area they can manage.');
  return { role: role as 'admin' | 'manager' | 'user', permissions };
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const idToken = typeof body.idToken === 'string' ? body.idToken : '';

    if (body.action === 'create') {
      const admin = await verifyAdmin(idToken, 'Only full admins can add users.');
      const sa = serviceAccountFromEnv(process.env);
      if (!sa) throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not set on the server, so accounts can’t be created.', 500);

      const name = String(body.name || '').trim().slice(0, 80);
      const email = String(body.email || '').trim().toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      if (!name) throw new HttpError('Enter the person’s name.');
      if (!EMAIL_RE.test(email) || email.length > 128) throw new HttpError('Enter a valid email address.');
      if (password.length < 8) throw new HttpError('The password needs at least 8 characters.');
      if (password.length > 128) throw new HttpError('That password is too long.');
      const { role, permissions } = accessFrom(body);

      let uid: string;
      try {
        uid = await createAuthUser(sa, email, password, name);
      } catch (err) {
        if (err instanceof HttpError && err.status === 409) {
          throw new HttpError('This email already has a Jazba account. Find it in the list below and use “Access” to change what it can do.', 409);
        }
        throw err;
      }
      try {
        await createDocuments(sa, [
          {
            path: `users/${uid}`,
            data: {
              uid, email, name, phone: '', role, status: 'active', createdAt: new Date().toISOString(),
              ...(role === 'manager' ? { permissions } : {}),
            },
          },
        ]);
      } catch (err) {
        // No half-made accounts: without its profile the login has no role.
        await deleteAuthUser(sa, uid).catch(() => undefined);
        console.error('admin-users: profile not saved:', (err as Error)?.message || err);
        throw new HttpError('Could not save the new account. Try again.', 502);
      }
      console.log(`Account ${email} (${role}${permissions.length ? `: ${permissions.join(', ')}` : ''}) created by ${admin.email}.`);
      res.status(200).json({ ok: true, uid, email, name, role, permissions });
      return;
    }

    if (body.action === 'create-organizer') {
      // An approved organiser with their own login, made by a full admin:
      // the same records an approved application ends with (users/<uid> with
      // the organiser role + organizers/<uid>), so they can sign in to the
      // organiser portal, edit their profile and run their events.
      const admin = await verifyAdmin(idToken, 'Only full admins can add organisers.');
      const sa = serviceAccountFromEnv(process.env);
      if (!sa) throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not set on the server, so accounts can’t be created.', 500);

      const companyName = String(body.companyName || '').trim().slice(0, 120);
      const contactName = String(body.contactName || '').trim().slice(0, 120);
      const email = String(body.email || '').trim().toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      if (!companyName) throw new HttpError('Enter the organiser or company name.');
      if (!EMAIL_RE.test(email) || email.length > 128) throw new HttpError('Enter a valid email address.');
      if (password.length < 8) throw new HttpError('The password needs at least 8 characters.');
      if (password.length > 128) throw new HttpError('That password is too long.');

      let uid: string;
      try {
        uid = await createAuthUser(sa, email, password, contactName || companyName);
      } catch (err) {
        if (err instanceof HttpError && err.status === 409) {
          throw new HttpError('This email already has a Jazba account. Use a different email for the organiser login.', 409);
        }
        throw err;
      }
      const now = new Date().toISOString();
      try {
        await createDocuments(sa, [
          {
            path: `users/${uid}`,
            data: { uid, email, name: (contactName || companyName).slice(0, 80), phone: '', role: 'organizer', status: 'active', createdAt: now },
          },
          {
            path: `organizers/${uid}`,
            data: {
              id: uid, userId: uid, companyName, contactName, email, phone: '', logoUrl: '', bannerUrl: '',
              description: '', website: '', location: '', specialties: [], socialLinks: {}, featured: false,
              status: 'approved', createdAt: now, updatedAt: now, reviewedAt: now,
            },
          },
        ]);
      } catch (err) {
        await deleteAuthUser(sa, uid).catch(() => undefined);
        console.error('admin-users: organiser not saved:', (err as Error)?.message || err);
        throw new HttpError('Could not save the new organiser. Try again.', 502);
      }
      console.log(`Organiser ${companyName} (${email}) created with a login by ${admin.email}.`);
      res.status(200).json({ ok: true, uid, organizerId: uid, email, companyName });
      return;
    }

    if (body.action === 'organizer-add-login') {
      // An organiser profile an admin added without a login gets one: a new
      // email + password account, and the profile moves to that account's id
      // (organizers/<uid>), which is how the organiser portal finds it.
      const admin = await verifyAdmin(idToken, 'Only full admins can create organiser logins.');
      const sa = serviceAccountFromEnv(process.env);
      if (!sa) throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not set on the server, so logins can’t be created.', 500);

      const oldId = String(body.organizerId || '');
      if (!UID_RE.test(oldId)) throw new HttpError('Unknown organiser.');
      const org = await getDocument(sa, `organizers/${oldId}`);
      if (!org) throw new HttpError('That organiser profile no longer exists.', 404);
      if (org.userId === oldId) throw new HttpError('This organiser already has a login. Use “Change login email or password”.', 409);

      const email = String(body.email || '').trim().toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      if (!EMAIL_RE.test(email) || email.length > 128) throw new HttpError('Enter a valid email address.');
      if (password.length < 8) throw new HttpError('The password needs at least 8 characters.');
      if (password.length > 128) throw new HttpError('That password is too long.');
      const companyName = String(org.companyName || '').slice(0, 120);
      const contactName = String(org.contactName || '').slice(0, 120);

      // The email may already have a Jazba login (made earlier for this
      // organiser, or a customer sign-up): use that login and give it this
      // password, rather than refusing. Admin, staff and artist logins are
      // never turned into an organiser.
      let uid = await findAuthUserByEmail(sa, email);
      const reused = !!uid;
      if (reused) {
        if (email === BOOTSTRAP_ADMIN_EMAIL) throw new HttpError('That is the owner’s admin login. Use a different email for the organiser.', 409);
        const existingUser = await getDocument(sa, `users/${uid}`);
        const role = String(existingUser?.role || 'user');
        if (!['user', 'organizer'].includes(role)) {
          throw new HttpError(`This email belongs to a Jazba ${role === 'manager' ? 'limited admin' : role} login. Use a different email for the organiser.`, 409);
        }
        const otherProfile = await getDocument(sa, `organizers/${uid}`);
        if (otherProfile && otherProfile.userId === uid && String(otherProfile.companyName || '') && String(otherProfile.companyName) !== companyName && otherProfile.status === 'approved') {
          throw new HttpError(`This email is already the login of another organiser (${otherProfile.companyName}). Use a different email.`, 409);
        }
        await setAuthPassword(sa, uid, password);
      } else {
        uid = await createAuthUser(sa, email, password, contactName || companyName);
      }
      const now = new Date().toISOString();
      const { id: _id, ...profile } = org;
      try {
        // Update-or-create: the reused login may already have these documents.
        const existingUser = reused ? await getDocument(sa, `users/${uid}`) : null;
        await patchDocument(sa, `users/${uid}`, {
          uid,
          email,
          name: String(existingUser?.name || '') || (contactName || companyName).slice(0, 80),
          phone: String(existingUser?.phone || '') || String(org.phone || ''),
          role: 'organizer',
          status: 'active',
          createdAt: String(existingUser?.createdAt || '') || now,
          updatedAt: now,
        });
        await patchDocument(sa, `organizers/${uid}`, {
          ...profile,
          id: uid,
          userId: uid,
          email: String(org.email || '') || email,
          status: 'approved',
          createdAt: String(org.createdAt || '') || now,
          updatedAt: now,
          reviewedAt: String(org.reviewedAt || '') || now,
        });
      } catch (err) {
        if (!reused) await deleteAuthUser(sa, uid).catch(() => undefined);
        console.error('admin-users: organiser login not saved:', (err as Error)?.message || err);
        throw new HttpError('Could not save the organiser login. Try again.', 502);
      }
      // Private details (fee, payout) and any events owned by the old id move too.
      const priv = await getDocument(sa, `organizerPrivate/${oldId}`).catch(() => null);
      if (priv) {
        const { id: _pid, ...rest } = priv;
        try {
          await patchDocument(sa, `organizerPrivate/${uid}`, rest);
          await deleteDocument(sa, `organizerPrivate/${oldId}`);
        } catch {
          /* keep the old copy if the move failed */
        }
      }
      const owned = await queryDocuments(sa, 'events', [{ field: 'organizerId', op: 'EQUAL', value: oldId }]).catch(() => []);
      for (const e of owned) await patchDocument(sa, `events/${e.id}`, { organizerId: uid, updatedAt: now }).catch(() => undefined);
      if (uid !== oldId) await deleteDocument(sa, `organizers/${oldId}`);
      console.log(`Organiser ${companyName} given a login (${email}) by ${admin.email}; profile ${oldId} → ${uid}.`);
      res.status(200).json({ ok: true, organizerId: uid, email, companyName, reused });
      return;
    }

    if (body.action === 'organizer-login') {
      // A full admin changes the email an organiser signs in with, sets them
      // a new password, or both — e.g. before sharing the login with them.
      const admin = await verifyAdmin(idToken, 'Only full admins can change organiser logins.');
      const sa = serviceAccountFromEnv(process.env);
      if (!sa) throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not set on the server, so logins can’t be changed.', 500);

      const uid = String(body.organizerId || '');
      if (!UID_RE.test(uid)) throw new HttpError('Unknown organiser.');
      const [org, profile] = await Promise.all([getDocument(sa, `organizers/${uid}`), getDocument(sa, `users/${uid}`)]);
      // Only organisers with their own login: the profile's id is the account's id.
      if (!org || org.userId !== uid || !profile) throw new HttpError('This organiser has no login of its own.', 404);
      if (String(profile.role || '') !== 'organizer') throw new HttpError('That account is not an organiser login.', 400);

      const oldEmail = String(profile.email || '').toLowerCase();
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const changeEmail = !!email && email !== oldEmail;
      if (email && (!EMAIL_RE.test(email) || email.length > 128)) throw new HttpError('Enter a valid email address.');
      if (password && password.length < 8) throw new HttpError('The password needs at least 8 characters.');
      if (password.length > 128) throw new HttpError('That password is too long.');
      if (!changeEmail && !password) throw new HttpError('Enter a new login email or a new password.');

      if (changeEmail) {
        try {
          await setAuthEmail(sa, uid, email);
        } catch (err) {
          if (err instanceof HttpError && err.status === 409) {
            throw new HttpError('This email already has a Jazba account. Choose a different email for this organiser.', 409);
          }
          throw err;
        }
        const now = new Date().toISOString();
        await patchDocument(sa, `users/${uid}`, { email, updatedAt: now }, { mustExist: true });
        // The public contact email follows the login only if it was the same address.
        if (String(org.email || '').toLowerCase() === oldEmail) {
          await patchDocument(sa, `organizers/${uid}`, { email, updatedAt: now }, { mustExist: true });
        }
      }
      if (password) await setAuthPassword(sa, uid, password);
      console.log(
        `Organiser login ${oldEmail || uid}: ${[changeEmail && `email → ${email}`, password && 'new password'].filter(Boolean).join(', ')} by ${admin.email}.`,
      );
      res.status(200).json({ ok: true, uid, email: changeEmail ? email : oldEmail, passwordChanged: !!password });
      return;
    }

    if (body.action === 'reset-two-step') {
      // Someone lost the phone with their authenticator app: take two-step
      // sign-in off their login so they can get back in with their password.
      const admin = await verifyAdmin(idToken, 'Only full admins can turn off someone’s two-step sign-in.');
      const sa = serviceAccountFromEnv(process.env);
      if (!sa) throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not set on the server.', 500);
      const uid = String(body.uid || '');
      if (!UID_RE.test(uid)) throw new HttpError('Unknown account.');
      if (uid === admin.uid) throw new HttpError('Turn your own two-step sign-in off on your Account settings page.', 403);
      const [email, profile] = await Promise.all([resetTwoStep(sa, uid), getDocument(sa, `users/${uid}`)]);
      const who = email || String(profile?.email || uid);
      await logActivity(sa, {
        by: admin.email || admin.uid,
        byUid: admin.uid,
        actor: 'admin',
        action: 'account.two-step-off',
        summary: `Turned off two-step sign-in for ${who}`,
        organizerId: profile?.role === 'organizer' ? uid : '',
      });
      // Tell the account owner, so a change they didn't ask for doesn't go unnoticed.
      const mail = mailConfigFromEnv(process.env);
      if (mail && email) {
        await sendEmail(mail, {
          to: email,
          subject: 'Two-step sign-in was turned off on your Jazba account',
          html: layout(
            'Two-step sign-in turned off',
            para('The Jazba team has turned off two-step sign-in on your account, so you can sign in with your password alone.') +
              para('You can turn it on again any time from your account settings. If you didn’t ask for this, reply to this email straight away.'),
          ),
          replyTo: ADMIN_INBOX,
        }).catch((err: any) => console.error('Two-step reset email failed:', err?.message || err));
      }
      console.log(`Two-step sign-in turned off for ${who} by ${admin.email}.`);
      res.status(200).json({ ok: true });
      return;
    }

    if (body.action === 'set-access') {
      const admin = await verifyAdmin(idToken, 'Only full admins can change access.');
      const sa = serviceAccountFromEnv(process.env);
      if (!sa) throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not set on the server, so access can’t be changed.', 500);

      const uid = String(body.uid || '');
      if (!UID_RE.test(uid)) throw new HttpError('Unknown account.');
      if (uid === admin.uid) throw new HttpError('You can’t change your own access. Ask another full admin.', 403);
      const profile = await getDocument(sa, `users/${uid}`);
      if (!profile) throw new HttpError('That account has no profile yet.', 404);
      if (String(profile.email || '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) throw new HttpError('The owner account always keeps full access.', 403);
      // Organisers, artists and door staff have their own screens.
      if (!ACCESS_ROLES.has(String(profile.role || 'user'))) {
        throw new HttpError('Organiser, artist and door staff accounts are managed on their own pages.', 400);
      }
      const { role, permissions } = accessFrom(body);
      await patchDocument(sa, `users/${uid}`, { role, permissions, updatedAt: new Date().toISOString() }, { mustExist: true });
      console.log(`Access for ${profile.email || uid} set to ${role}${permissions.length ? `: ${permissions.join(', ')}` : ''} by ${admin.email}.`);
      res.status(200).json({ ok: true, uid, role, permissions });
      return;
    }

    if (body.action === 'assign-event') {
      // Hand an event to an organiser with a login, so it shows in their
      // portal (which lists events whose organizerId is their account).
      // Done here and read back, so the admin sees whether it really worked.
      const admin = await verifyPermission(idToken, 'events', 'Your account can’t manage events.');
      const sa = serviceAccountFromEnv(process.env);
      if (!sa) throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not set on the server.', 500);

      const eventId = String(body.eventId || '');
      const organizerId = String(body.organizerId || '');
      if (!UID_RE.test(organizerId)) throw new HttpError('Unknown organiser.');
      if (!/^[A-Za-z0-9_-]{1,160}$/.test(eventId)) throw new HttpError('Unknown event.');
      const org = await getDocument(sa, `organizers/${organizerId}`);
      if (!org || org.userId !== organizerId) throw new HttpError('This organiser has no login yet — create one first, then assign the event.', 400);
      const owner = await getDocument(sa, `users/${organizerId}`);
      if (String(owner?.role || '') !== 'organizer') throw new HttpError('That organiser’s login doesn’t have the organiser role yet. Suspend then reinstate them, and try again.', 400);

      const now = new Date().toISOString();
      const existingEvent = await getDocument(sa, `events/${eventId}`);
      if (existingEvent) {
        await patchDocument(sa, `events/${eventId}`, { organizerId, updatedAt: now }, { mustExist: true });
      } else {
        // An event defined only in the site's code: save its copy first.
        const seed = body.seed && typeof body.seed === 'object' && !Array.isArray(body.seed) ? body.seed : null;
        if (!seed || seed.id !== eventId) throw new HttpError('That event isn’t saved in the database yet. Open it in Events and save it once, then assign it.', 400);
        if (JSON.stringify(seed).length > 200_000) throw new HttpError('That event is too large to save.', 400);
        await patchDocument(sa, `events/${eventId}`, { ...seed, id: eventId, status: String(seed.status || 'published'), organizerId, createdAt: now, updatedAt: now });
      }
      const check = await getDocument(sa, `events/${eventId}`);
      if (!check || check.organizerId !== organizerId) throw new HttpError('The event didn’t save to this organiser. Please try again.', 502);
      const theirs = await queryDocuments(sa, 'events', [{ field: 'organizerId', op: 'EQUAL', value: organizerId }]);
      console.log(`Event ${eventId} assigned to organiser ${org.companyName} (${organizerId}) by ${admin.email || admin.uid}.`);
      res.status(200).json({
        ok: true,
        eventId,
        title: String(check.title || ''),
        organizerId,
        companyName: String(org.companyName || ''),
        loginEmail: String(owner?.email || ''),
        portalEvents: theirs.map((e) => String(e.title || e.id)),
      });
      return;
    }

    await verifyAdmin(idToken, 'Only admins can see accounts.');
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
