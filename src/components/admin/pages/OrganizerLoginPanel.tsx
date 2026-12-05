import React, { useState } from "react";
import { Check, Copy, KeyRound, Loader2, UserPlus, Wand2 } from "lucide-react";
import { addOrganizerLogin, createOrganizerLogin, suggestAccountPassword, updateOrganizerLogin } from "../../../services/adminUsersService";
import { isSelfRegistered } from "../../../services/organizerService";
import type { OrganizerProfile } from "../../../services/backendService";
import { useAdmin } from "../AdminContext";
import { Field, Panel, btnOutline, btnPrimary, inputCls } from "../ui";

/**
 * "Add organiser with login": an approved organiser profile plus an email +
 * password login, made by a full admin and handed over later. With it they
 * sign in to the organiser portal (/organizer), edit their own profile and
 * bio, edit their event pages, and see their ticket sales (ticket types,
 * prices and issuing tickets stay with the Jazba team).
 */
export function OrganizerLoginPanel({ onClose }: { onClose: () => void }) {
  const { notify, fail, reload, navigate } = useAdmin();
  const [companyName, setCompanyName] = useState("");
  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState(() => suggestAccountPassword());
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ organizerId: string; companyName: string; email: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const made = await createOrganizerLogin({ companyName: companyName.trim(), contactName: contactName.trim(), email: email.trim(), password });
      setDone({ organizerId: made.organizerId, companyName: made.companyName, email: made.email, password });
      notify(`${made.companyName} added, with a login for ${made.email}.`);
      reload();
    } catch (err) {
      fail((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const signInUrl = `${window.location.origin}/organizer`;
  const copyDetails = async () => {
    if (!done) return;
    try {
      await navigator.clipboard.writeText(
        `${done.companyName}: Jazba Tickets organiser login\nSign in at: ${signInUrl}\nEmail: ${done.email}\nPassword: ${done.password}\n\nAfter signing in you can update your profile and bio, manage your event pages, and follow your ticket sales, orders and attendees.`,
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      fail("Couldn't copy. Select the details and copy them by hand.");
    }
  };

  if (done) {
    return (
      <Panel
        title="Organiser added"
        sub="Send these details to them privately when you're ready. This is the only time the password is shown. They can change it after signing in."
        className="mb-6"
      >
        <dl className="grid grid-cols-[110px_1fr] gap-y-2 text-sm">
          <dt className="text-[#8a8a8a]">Organiser</dt><dd className="font-bold">{done.companyName}</dd>
          <dt className="text-[#8a8a8a]">Sign in at</dt><dd className="font-mono break-all">{signInUrl}</dd>
          <dt className="text-[#8a8a8a]">Email</dt><dd className="font-mono break-all">{done.email}</dd>
          <dt className="text-[#8a8a8a]">Password</dt><dd className="font-mono break-all">{done.password}</dd>
        </dl>
        <div className="flex flex-wrap gap-2 mt-5">
          <button type="button" className={btnPrimary} onClick={copyDetails}>
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />} {copied ? "Copied" : "Copy login details"}
          </button>
          <button type="button" className={btnOutline} onClick={() => navigate(`/admin/organizers/edit/${encodeURIComponent(done.organizerId)}`)}>
            Fill in their profile now
          </button>
          <button type="button" className={btnOutline} onClick={onClose}>Done</button>
        </div>
      </Panel>
    );
  }

  return (
    <Panel
      title="Add organiser with login"
      sub="Creates an approved organiser profile and a login you can hand over later. They can then update their profile and bio, edit their event pages, and see their ticket sales, orders and attendees. Ticket types and prices stay with you."
      className="mb-6"
      action={<button type="button" className={btnOutline} onClick={onClose}>Cancel</button>}
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Organiser / company name">
          <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} required maxLength={120} placeholder="e.g. Toshi Music (SMC-Private Limited)" className={inputCls} />
        </Field>
        <Field label="Contact name (optional)">
          <input value={contactName} onChange={(e) => setContactName(e.target.value)} maxLength={120} placeholder="Who you deal with" className={inputCls} />
        </Field>
        <Field label="Login email" hint="They sign in with this. Nothing is emailed to it.">
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={128} placeholder="team@company.com" className={inputCls} />
        </Field>
        <Field label="Password" hint="At least 8 characters. You'll see it again after creating the login.">
          <div className="flex gap-2">
            <input value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} maxLength={128} className={`${inputCls} font-mono`} />
            <button type="button" className={btnOutline} onClick={() => setPassword(suggestAccountPassword())} title="Suggest a new password">
              <Wand2 className="w-4 h-4" /> New
            </button>
          </div>
        </Field>
        <div className="sm:col-span-2">
          <button type="submit" className={btnPrimary} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />} Create organiser and login
          </button>
        </div>
      </form>
    </Panel>
  );
}

/**
 * On an organiser's page: change the email they sign in with and/or set them
 * a new password (full admins only), then copy the login to send them.
 */
export function OrganizerLoginEditor({
  organizerId,
  companyName,
  currentEmail,
  onChanged,
}: {
  organizerId: string;
  companyName: string;
  currentEmail: string;
  onChanged: () => void;
}) {
  const { notify, fail } = useAdmin();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(currentEmail);
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ email: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const signInUrl = `${window.location.origin}/organizer`;

  const start = () => {
    setEmail(currentEmail);
    setPassword("");
    setDone(null);
    setOpen(true);
  };

  const submit = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    const nextEmail = email.trim().toLowerCase();
    const emailChanged = !!nextEmail && nextEmail !== currentEmail.toLowerCase();
    if (!emailChanged && !password) {
      fail("Change the login email or enter a new password first.");
      return;
    }
    if (emailChanged && !window.confirm(`Change ${companyName}'s login from ${currentEmail || "(none)"} to ${nextEmail}? They'll sign in with the new email from now on.`)) return;
    setSaving(true);
    try {
      const r = await updateOrganizerLogin({ organizerId, ...(emailChanged ? { email: nextEmail } : {}), ...(password ? { password } : {}) });
      setDone({ email: r.email, password });
      notify(
        emailChanged && password
          ? `Login changed to ${r.email}, with a new password.`
          : emailChanged
            ? `Login email changed to ${r.email}.`
            : "New password set.",
      );
      setOpen(false);
      onChanged();
    } catch (err) {
      fail((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const copyDetails = async () => {
    if (!done) return;
    try {
      await navigator.clipboard.writeText(
        `${companyName}: Jazba Tickets organiser login\nSign in at: ${signInUrl}\nEmail: ${done.email}${done.password ? `\nPassword: ${done.password}` : ""}`,
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      fail("Couldn't copy. Select the details and copy them by hand.");
    }
  };

  if (open) {
    return (
      <div
        className="space-y-3 border-t border-[#f2f2f2] pt-4"
        // Enter saves the login, not the profile form this may sit inside.
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
            e.preventDefault();
            void submit();
          }
        }}
      >
        <Field label="Login email (username)" hint="The email they sign in with. Nothing is sent to it.">
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={128} className={inputCls} />
        </Field>
        <Field label="New password" hint="Leave empty to keep their current password.">
          <div className="flex gap-2">
            <input value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} maxLength={128} placeholder="Unchanged" className={`${inputCls} font-mono`} />
            <button type="button" className={btnOutline} onClick={() => setPassword(suggestAccountPassword())} title="Suggest a password">
              <Wand2 className="w-4 h-4" />
            </button>
          </div>
        </Field>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} disabled={saving} onClick={submit}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} Save login
          </button>
          <button type="button" className={btnOutline} onClick={() => setOpen(false)} disabled={saving}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 border-t border-[#f2f2f2] pt-4">
      {done && (
        <div className="bg-[#f7f7f7] border border-[#e4e4e4] p-3 text-xs space-y-1">
          <p className="font-bold text-sm">Updated login</p>
          <p>
            <span className="text-[#8a8a8a]">Sign in at </span>
            <span className="font-mono break-all">{signInUrl}</span>
          </p>
          <p>
            <span className="text-[#8a8a8a]">Email </span>
            <span className="font-mono break-all">{done.email}</span>
          </p>
          {done.password && (
            <p>
              <span className="text-[#8a8a8a]">Password </span>
              <span className="font-mono break-all">{done.password}</span>
            </p>
          )}
          <button type="button" className={`${btnOutline} mt-2`} onClick={copyDetails}>
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />} {copied ? "Copied" : "Copy login details"}
          </button>
        </div>
      )}
      <p className="text-xs text-[#666]">
        They sign in at <span className="font-mono">{signInUrl}</span>
      </p>
      <button type="button" className={`${btnOutline} w-full`} onClick={start}>
        <KeyRound className="w-4 h-4" /> Change login email or password
      </button>
    </div>
  );
}

/**
 * "Sign-in account" on an organiser's edit page: the login they use at
 * /organizer. With a login: its email, and (full admins) change the email or
 * password. Without one: create a login for this profile.
 */
export function OrganizerSignInPanel({ org }: { org: OrganizerProfile }) {
  const { data, access, authUserFor, reload, notify, fail, navigate } = useAdmin();
  const hasLogin = isSelfRegistered(org);
  const account = hasLogin ? data.users.find((u) => u.uid === org.userId) : undefined;
  const loginEmail = account ? authUserFor(account.uid)?.email || account.email || "" : "";

  const [email, setEmail] = useState(org.email || "");
  const [password, setPassword] = useState(() => suggestAccountPassword());
  const [saving, setSaving] = useState(false);
  const [made, setMade] = useState<{ organizerId: string; email: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const signInUrl = `${window.location.origin}/organizer`;

  const create = async () => {
    if (!window.confirm(`Set up the login for ${org.companyName} with ${email.trim() || "this email"}? If that email already has a Jazba login it is connected to this organiser and given this password. They sign in at ${signInUrl}.`)) return;
    setSaving(true);
    try {
      const r = await addOrganizerLogin({ organizerId: org.id!, email: email.trim(), password });
      setMade({ organizerId: r.organizerId, email: r.email, password });
      notify(r.reused ? `The existing login for ${r.email} is now ${org.companyName}'s organiser login, with the new password.` : `Login created for ${org.companyName}.`);
    } catch (err) {
      fail((err as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const copy = async () => {
    if (!made) return;
    try {
      await navigator.clipboard.writeText(`${org.companyName}: Jazba Tickets organiser login\nSign in at: ${signInUrl}\nEmail: ${made.email}\nPassword: ${made.password}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      fail("Couldn't copy. Select the details and copy them by hand.");
    }
  };

  return (
    <Panel title="Sign-in account" sub={`The login they use at ${signInUrl.replace(/^https?:\/\//, "")}. Their username is their login email.`}>
      {made ? (
        <div className="space-y-3 text-sm">
          <p className="font-bold">Login created. Send these details to them privately — the password isn't shown again.</p>
          <dl className="grid grid-cols-[100px_1fr] gap-y-1.5">
            <dt className="text-[#8a8a8a]">Sign in at</dt><dd className="font-mono break-all">{signInUrl}</dd>
            <dt className="text-[#8a8a8a]">Email</dt><dd className="font-mono break-all">{made.email}</dd>
            <dt className="text-[#8a8a8a]">Password</dt><dd className="font-mono break-all">{made.password}</dd>
          </dl>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnPrimary} onClick={copy}>
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />} {copied ? "Copied" : "Copy login details"}
            </button>
            <button
              type="button"
              className={btnOutline}
              onClick={async () => {
                await reload();
                navigate(`/admin/organizers/edit/${encodeURIComponent(made.organizerId)}`);
              }}
            >
              Done
            </button>
          </div>
        </div>
      ) : hasLogin ? (
        account ? (
          <div className="space-y-3">
            <p className="text-sm">
              <span className="text-[#8a8a8a]">Login email (username): </span>
              <span className="font-bold break-all">{loginEmail || "—"}</span>
            </p>
            {access?.full ? (
              <OrganizerLoginEditor organizerId={org.id!} companyName={org.companyName} currentEmail={loginEmail} onChanged={reload} />
            ) : (
              <p className="text-xs text-[#8a8a8a]">Only full admins can change logins.</p>
            )}
          </div>
        ) : (
          <p className="text-sm text-[#8a8a8a]">Loading their account…</p>
        )
      ) : !access?.full ? (
        <p className="text-sm text-[#666]">This profile has no login yet. A full admin can create one here.</p>
      ) : (
        <div
          className="space-y-3"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
              e.preventDefault();
              void create();
            }
          }}
        >
          <p className="text-sm text-[#666]">
            This profile has <span className="font-bold text-black">no login yet</span>. Create one so they can sign in, edit their profile and see their events and ticket sales.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Login email (username)" hint="Nothing is emailed to it.">
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={128} placeholder="team@company.com" className={inputCls} />
            </Field>
            <Field label="Password" hint="At least 8 characters.">
              <div className="flex gap-2">
                <input value={password} onChange={(e) => setPassword(e.target.value)} maxLength={128} className={`${inputCls} font-mono`} />
                <button type="button" className={btnOutline} onClick={() => setPassword(suggestAccountPassword())} title="Suggest a password">
                  <Wand2 className="w-4 h-4" />
                </button>
              </div>
            </Field>
          </div>
          <button type="button" className={btnPrimary} disabled={saving} onClick={create}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />} Create login
          </button>
        </div>
      )}
    </Panel>
  );
}
