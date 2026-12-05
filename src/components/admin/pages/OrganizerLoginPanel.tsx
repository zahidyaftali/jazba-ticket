import React, { useState } from "react";
import { Check, Copy, Loader2, UserPlus, Wand2 } from "lucide-react";
import { createOrganizerLogin, suggestAccountPassword } from "../../../services/adminUsersService";
import { useAdmin } from "../AdminContext";
import { Field, Panel, btnOutline, btnPrimary, inputCls } from "../ui";

/**
 * "Add organiser with login": an approved organiser profile plus an email +
 * password login, made by a full admin and handed over later. With it they
 * sign in to the organiser portal (/organizer), edit their own profile and
 * bio, and create and manage their events and tickets.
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
        `${done.companyName}: Jazba Tickets organiser login\nSign in at: ${signInUrl}\nEmail: ${done.email}\nPassword: ${done.password}\n\nAfter signing in you can update your profile and bio, and manage your events and tickets.`,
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
      sub="Creates an approved organiser profile and a login you can hand over later. They can then update their profile and bio, and manage their own events and tickets."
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
