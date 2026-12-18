// Two-step sign-in (a 6-digit code from an authenticator app, as well as
// the password), built on Firebase's TOTP multi-factor authentication.
//
// - useTwoStepGate(): wraps any sign-in or re-authentication. When the
//   account has two-step sign-in, it asks for the code, then carries on.
// - TwoStepSettings: turn it on (scan a QR code, type a code) or off, on the
//   account pages of the admin portal, the organiser portal and the dashboard.
//
// The Jazba team switches the feature on for the whole site once, from the
// admin Account page (api/_lib/twoStepConfig.ts). Until then setting it up
// says so instead of failing.
import React, { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Check, Copy, KeyRound, Loader2, ShieldCheck, ShieldOff, X } from "lucide-react";
import {
  accountEmail,
  auth,
  EmailAuthProvider,
  FacebookAuthProvider,
  getMultiFactorResolver,
  GoogleAuthProvider,
  multiFactor,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  TotpMultiFactorGenerator,
  type MultiFactorError,
  type MultiFactorInfo,
  type MultiFactorResolver,
  type TotpSecret,
  type User,
  type UserCredential,
} from "../firebase";
import { useTwoStepOnForSite } from "../twoStepSite";

const ISSUER = "Jazba Tickets";
/** Thrown by the gate when the person closes the code prompt. */
export const TWO_STEP_CANCELLED = "auth/two-step-cancelled";

export const isTwoStepCancel = (err: unknown) => (err as { code?: string } | null)?.code === TWO_STEP_CANCELLED;

/** The authenticator-app factors on an account. */
export function appFactors(user: User | null): MultiFactorInfo[] {
  if (!user) return [];
  try {
    return multiFactor(user).enrolledFactors.filter((f) => f.factorId === TotpMultiFactorGenerator.FACTOR_ID);
  } catch {
    return [];
  }
}

/** Whether to show someone the two-step settings: once it's switched on for
 *  the site, or straight away when they already have an app added (so they
 *  can always turn it off). */
export function useTwoStepShown(): boolean {
  return useTwoStepOnForSite(appFactors(auth.currentUser).length > 0);
}

/** A message for a failed code or set-up step. */
export function twoStepMessage(err: unknown): string {
  const code = (err as { code?: string } | null)?.code || "";
  switch (code) {
    case "auth/invalid-verification-code":
      return "That code isn’t right. Type the newest 6-digit code from your authenticator app.";
    case "auth/totp-challenge-timeout":
    case "auth/code-expired":
    case "auth/missing-multi-factor-session":
    case "auth/invalid-multi-factor-session":
      return "That took too long. Close this and sign in again.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a few minutes and try again.";
    case "auth/network-request-failed":
      return "No internet connection. Connect and try again.";
    case "auth/operation-not-allowed":
    case "auth/admin-restricted-operation":
      return "Two-step sign-in isn’t switched on for Jazba Tickets yet.";
    case "auth/maximum-second-factor-count-exceeded":
      return "This account already has the most authenticator apps it can have. Remove one first.";
    case "auth/second-factor-already-in-use":
      return "That authenticator app is already added to this account.";
    case "auth/unverified-email":
      return "Verify your email address first.";
    default:
      return "That didn’t work. Please try again.";
  }
}

// ── Code prompt (sign-in and re-authentication) ──────────────────────────

interface Pending {
  resolver: MultiFactorResolver;
  resolve: (cred: UserCredential) => void;
  reject: (err: unknown) => void;
}

/** Wrap a sign-in: `await gate.run(() => signInWithEmailAndPassword(...))`.
 *  If the account uses two-step sign-in, `gate.prompt` asks for the code
 *  and the promise settles once it's checked (or rejects with
 *  TWO_STEP_CANCELLED when the person closes the prompt). Render
 *  `gate.prompt` anywhere on the page. */
export function useTwoStepGate() {
  const [pending, setPending] = useState<Pending | null>(null);

  const run = useCallback(async <T extends UserCredential>(fn: () => Promise<T>): Promise<UserCredential> => {
    try {
      return await fn();
    } catch (err) {
      if ((err as { code?: string } | null)?.code !== "auth/multi-factor-auth-required") throw err;
      const resolver = getMultiFactorResolver(auth, err as MultiFactorError);
      if (!resolver.hints.some((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID)) {
        throw Object.assign(new Error("This account uses a kind of two-step sign-in this page can’t handle. Email info@jazbatickets.com for help."), {
          code: "auth/unsupported-second-factor",
        });
      }
      return new Promise<UserCredential>((resolve, reject) => setPending({ resolver, resolve, reject }));
    }
  }, []);

  const prompt = pending ? (
    <TwoStepPrompt
      resolver={pending.resolver}
      onDone={(cred) => {
        setPending(null);
        pending.resolve(cred);
      }}
      onCancel={() => {
        setPending(null);
        pending.reject(Object.assign(new Error("Cancelled"), { code: TWO_STEP_CANCELLED }));
      }}
    />
  ) : null;

  return { run, prompt };
}

/** Six digits, typed or pasted (spaces and dashes dropped). */
const digits = (v: string) => v.replace(/\D/g, "").slice(0, 6);

function CodeInput({ value, onChange, autoFocus = true, id }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; id?: string }) {
  return (
    <input
      id={id}
      value={value}
      onChange={(e) => onChange(digits(e.target.value))}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]{6}"
      maxLength={7}
      autoFocus={autoFocus}
      placeholder="123456"
      aria-label="6-digit code"
      className="w-full border-2 border-black px-3 py-3 text-center font-display font-extrabold text-2xl tracking-[0.4em] outline-none focus:border-[#a16207] text-black bg-white placeholder-[#cfcfcf]"
    />
  );
}

function TwoStepPrompt({ resolver, onDone, onCancel }: { resolver: MultiFactorResolver; onDone: (cred: UserCredential) => void; onCancel: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const tried = useRef("");
  const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);

  const submit = useCallback(
    async (value: string) => {
      if (!hint || value.length !== 6 || busy) return;
      tried.current = value;
      setBusy(true);
      setError("");
      try {
        const cred = await resolver.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hint.uid, value));
        onDone(cred);
      } catch (err) {
        setError(twoStepMessage(err));
        setCode("");
        setBusy(false);
      }
    },
    [hint, busy, resolver, onDone],
  );

  // Sends itself once six digits are in (not again for the same code).
  useEffect(() => {
    if (code.length === 6 && code !== tried.current) submit(code);
  }, [code, submit]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  return (
    <div className="fixed inset-0 z-[100] bg-black/75 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="two-step-title">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          tried.current = "";
          submit(code);
        }}
        className="bg-white text-black w-full max-w-sm p-6 border border-[#e4e4e4]"
      >
        <div className="flex items-start justify-between gap-3">
          <ShieldCheck className="w-8 h-8 shrink-0" />
          <button type="button" onClick={onCancel} disabled={busy} aria-label="Cancel" className="p-1 -m-1 cursor-pointer disabled:opacity-40">
            <X className="w-5 h-5" />
          </button>
        </div>
        <h2 id="two-step-title" className="font-display font-extrabold text-2xl leading-tight mt-3">
          Enter your code
        </h2>
        <p className="text-sm text-[#555] mt-2 leading-relaxed">
          Open your authenticator app and type the 6-digit code for {ISSUER}
          {hint?.displayName ? ` (${hint.displayName})` : ""}.
        </p>
        <div className="mt-5">
          <CodeInput value={code} onChange={setCode} />
        </div>
        {error && <p className="text-sm font-bold text-[#b91c1c] mt-3">{error}</p>}
        <button
          type="submit"
          disabled={busy || code.length !== 6}
          className="mt-5 w-full flex items-center justify-center gap-2 bg-[#ffed00] text-black font-bold py-3.5 cursor-pointer disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Verify
        </button>
        <p className="text-xs text-[#666] mt-4 leading-relaxed">
          Lost your phone? Email info@jazbatickets.com from this account’s email address and we’ll help you back in.
        </p>
      </form>
    </div>
  );
}

// ── Account settings ──────────────────────────────────────────────────────

type Step =
  | { kind: "idle" }
  | { kind: "reauth"; then: "setup" | "remove" }
  | { kind: "verify-email" }
  | { kind: "setup"; secret: TotpSecret; qr: string; key: string };

const btn = "inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold cursor-pointer disabled:opacity-50";
const btnMain = `${btn} bg-black text-white hover:bg-[#222]`;
const btnLine = `${btn} border border-black text-black bg-white hover:bg-[#f7f7f7]`;
const field = "w-full border border-[#d4d4d4] px-3 py-2.5 text-sm outline-none focus:border-black bg-white text-black";

/** Turn two-step sign-in on or off for the signed-in account.
 *  `siteHint`: what to say when the feature isn't switched on for the site. */
export function TwoStepSettings({ siteHint = "The Jazba team needs to switch it on first. Email info@jazbatickets.com." }: { siteHint?: string }) {
  const user = auth.currentUser;
  const gate = useTwoStepGate();
  const [factors, setFactors] = useState<MultiFactorInfo[]>(() => appFactors(user));
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);

  if (!user) return null;
  const providers = user.providerData.map((p) => p?.providerId);
  const hasPassword = providers.includes("password");
  const social = providers.includes("google.com") ? "Google" : providers.includes("facebook.com") ? "Facebook" : "";
  const on = factors.length > 0;

  const refresh = () => setFactors(appFactors(auth.currentUser));

  const fail = (err: unknown, retry: "setup" | "remove") => {
    const c = (err as { code?: string } | null)?.code || "";
    if (isTwoStepCancel(err)) return;
    if (c === "auth/requires-recent-login" || c === "auth/user-token-expired") {
      setStep({ kind: "reauth", then: retry });
      return;
    }
    if (c === "auth/unverified-email") {
      setStep({ kind: "verify-email" });
      return;
    }
    if (c === "auth/operation-not-allowed" || c === "auth/admin-restricted-operation") {
      setError(`Two-step sign-in isn’t switched on for Jazba Tickets yet. ${siteHint}`);
      return;
    }
    console.error("Two-step sign-in:", c, err);
    setError(twoStepMessage(err));
  };

  const startSetup = async () => {
    setBusy(true);
    setError("");
    setDone("");
    try {
      const session = await multiFactor(user).getSession();
      const secret = await TotpMultiFactorGenerator.generateSecret(session);
      const uri = secret.generateQrCodeUrl(accountEmail(user) || user.uid, ISSUER);
      const qr = await QRCode.toDataURL(uri, { margin: 1, width: 220 });
      setCode("");
      setStep({ kind: "setup", secret, qr, key: secret.secretKey });
    } catch (err) {
      fail(err, "setup");
    } finally {
      setBusy(false);
    }
  };

  const finishSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step.kind !== "setup" || code.length !== 6) return;
    setBusy(true);
    setError("");
    try {
      await multiFactor(user).enroll(TotpMultiFactorGenerator.assertionForEnrollment(step.secret, code), "Authenticator app");
      refresh();
      setStep({ kind: "idle" });
      setDone("Two-step sign-in is on. Next time you sign in, have your authenticator app ready.");
    } catch (err) {
      setCode("");
      fail(err, "setup");
    } finally {
      setBusy(false);
    }
  };

  /** `asked`: already confirmed (coming back from "confirm it's you"). */
  const remove = async (asked = false) => {
    if (!factors.length) return;
    if (!asked && !window.confirm("Turn off two-step sign-in? Your account will be protected by your password only.")) return;
    setBusy(true);
    setError("");
    setDone("");
    try {
      for (const f of factors) await multiFactor(user).unenroll(f);
      refresh();
      setDone("Two-step sign-in is off.");
    } catch (err) {
      if ((err as { code?: string } | null)?.code === "auth/user-token-expired") {
        refresh();
        setDone("Two-step sign-in is off. Please sign in again.");
      } else fail(err, "remove");
    } finally {
      setBusy(false);
    }
  };

  /** Confirm it's really them (Firebase asks for a recent sign-in), then carry on. */
  const reauth = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (step.kind !== "reauth") return;
    const then = step.then;
    setBusy(true);
    setError("");
    try {
      if (hasPassword) {
        await gate.run(() => reauthenticateWithCredential(user, EmailAuthProvider.credential(accountEmail(user), password)));
      } else {
        const provider = social === "Facebook" ? new FacebookAuthProvider() : new GoogleAuthProvider();
        await gate.run(() => reauthenticateWithPopup(user, provider));
      }
      setPassword("");
      setStep({ kind: "idle" });
      setBusy(false);
      if (then === "setup") await startSetup();
      else await remove(true);
      return;
    } catch (err) {
      const c = (err as { code?: string } | null)?.code || "";
      if (isTwoStepCancel(err)) setError("");
      else if (c === "auth/wrong-password" || c === "auth/invalid-credential" || c === "auth/invalid-login-credentials") setError("That password isn’t right.");
      else if (c === "auth/popup-closed-by-user" || c === "auth/cancelled-popup-request") setError("");
      else setError(twoStepMessage(err));
    }
    setBusy(false);
  };

  const sendVerification = async () => {
    setBusy(true);
    setError("");
    try {
      await sendEmailVerification(user);
      setDone(`We’ve sent a link to ${accountEmail(user)}. Click it, then come back and press “I’ve verified it”.`);
    } catch (err) {
      setError(twoStepMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const verified = async () => {
    setBusy(true);
    setError("");
    try {
      await user.reload();
      if (!auth.currentUser?.emailVerified) {
        setError("Your email isn’t verified yet. Click the link in the email first.");
        setBusy(false);
        return;
      }
      setDone("");
      setStep({ kind: "idle" });
      setBusy(false);
      await startSetup();
      return;
    } catch (err) {
      setError(twoStepMessage(err));
    }
    setBusy(false);
  };

  const copyKey = async (key: string) => {
    try {
      await navigator.clipboard.writeText(key);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // the key is on screen to type in
    }
  };

  return (
    <div className="text-black">
      {gate.prompt}
      <div className="flex items-start gap-3">
        {on ? <ShieldCheck className="w-6 h-6 shrink-0 text-[#2f5d1f]" /> : <ShieldOff className="w-6 h-6 shrink-0 text-[#8a8a8a]" />}
        <div className="flex-1 min-w-0">
          <p className="font-bold">Two-step sign-in is {on ? "on" : "off"}</p>
          <p className="text-sm text-[#555] mt-1 leading-relaxed">
            {on
              ? `When you sign in, you also type a code from your authenticator app${factors[0]?.enrollmentTime ? ` (added ${new Date(factors[0].enrollmentTime).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })})` : ""}.`
              : "Protect your account with a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password and others) as well as your password."}
          </p>
        </div>
      </div>

      {done && <p className="mt-4 text-sm font-bold bg-[#edf6e8] text-[#2f5d1f] px-3 py-2.5">{done}</p>}
      {error && <p className="mt-4 text-sm font-bold bg-[#f7ecec] text-[#7a2f2f] px-3 py-2.5">{error}</p>}

      {step.kind === "idle" && (
        <div className="mt-4">
          {on ? (
            <button type="button" className={btnLine} onClick={() => remove()} disabled={busy}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldOff className="w-4 h-4" />} Turn off
            </button>
          ) : (
            <button type="button" className={btnMain} onClick={startSetup} disabled={busy}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />} Set up two-step sign-in
            </button>
          )}
        </div>
      )}

      {step.kind === "reauth" && (
        <form onSubmit={reauth} className="mt-4 border border-[#e4e4e4] p-4 space-y-3">
          <p className="text-sm font-bold">First, confirm it’s you</p>
          {hasPassword ? (
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Your password"
              className={field}
              autoFocus
            />
          ) : (
            <p className="text-sm text-[#555]">You’ll be asked to sign in with {social || "your account"} again.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={btnMain} disabled={busy || (hasPassword && !password)}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} {hasPassword ? "Confirm" : `Continue with ${social || "sign-in"}`}
            </button>
            <button type="button" className={btnLine} onClick={() => setStep({ kind: "idle" })} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {step.kind === "verify-email" && (
        <div className="mt-4 border border-[#e4e4e4] p-4 space-y-3">
          <p className="text-sm font-bold">Verify your email address first</p>
          <p className="text-sm text-[#555]">Two-step sign-in needs a verified email, so you can always get back into your account.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnMain} onClick={sendVerification} disabled={busy}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Email me a link
            </button>
            <button type="button" className={btnLine} onClick={verified} disabled={busy}>
              I’ve verified it
            </button>
            <button type="button" className={btnLine} onClick={() => setStep({ kind: "idle" })} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {step.kind === "setup" && (
        <form onSubmit={finishSetup} className="mt-4 border border-[#e4e4e4] p-4">
          <ol className="text-sm text-[#333] space-y-1.5 list-decimal pl-5">
            <li>Open your authenticator app and add an account.</li>
            <li>Scan this QR code, or type the key below.</li>
            <li>Type the 6-digit code the app shows.</li>
          </ol>
          <div className="mt-4 flex flex-col sm:flex-row gap-4 sm:items-start">
            <img src={step.qr} alt="QR code to add Jazba Tickets to your authenticator app" width={180} height={180} className="border border-[#e4e4e4] shrink-0 self-center sm:self-start" />
            <div className="flex-1 min-w-0 space-y-3">
              <div>
                <p className="text-[10px] font-bold tracking-[0.18em] uppercase text-[#8a8a8a]">Key</p>
                <div className="flex items-center gap-2 mt-1">
                  <code className="text-sm font-bold break-all bg-[#f7f7f7] px-2 py-1.5 flex-1">{step.key.replace(/(.{4})/g, "$1 ").trim()}</code>
                  <button type="button" onClick={() => copyKey(step.key)} aria-label="Copy the key" className="p-2 border border-[#e4e4e4] cursor-pointer hover:bg-[#f7f7f7]">
                    {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label htmlFor="two-step-code" className="text-[10px] font-bold tracking-[0.18em] uppercase text-[#8a8a8a]">
                  Code from the app
                </label>
                <div className="mt-1">
                  <CodeInput id="two-step-code" value={code} onChange={setCode} />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className={btnMain} disabled={busy || code.length !== 6}>
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />} Turn on
                </button>
                <button type="button" className={btnLine} onClick={() => setStep({ kind: "idle" })} disabled={busy}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
