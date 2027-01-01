import React, { useEffect, useState } from "react";
import { auth } from "../../../firebase";
import { useAdmin } from "../AdminContext";
import { btnOutline, btnPrimary, inputCls, plural } from "../ui";

interface Status { total: number; groups: { buyer: number; newsletter: number; follower: number; account: number }; sent: number; left: number; today: number; dailyLimit: number; subject: string; html: string; testTo: string }

const people = (n: number) => (n === 1 ? "1 person" : `${n.toLocaleString()} people`);

async function call<T>(action: string, extra: Record<string, unknown> = {}): Promise<T> {
  const idToken = await auth.currentUser?.getIdToken();
  const res = await fetch("/api/admin-announce", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...extra, idToken, action }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

/** The Mehak Ali email to everyone on the site's lists: look, test, send. */
export default function BuyerEmail() {
  const { notify, fail } = useAdmin();
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "test" | "send" | "import">("");
  const [asking, setAsking] = useState(false);
  const [progress, setProgress] = useState(0);
  const [pasted, setPasted] = useState("");
  const [testTo, setTestTo] = useState("");
  const load = () => call<Status>("status").then(setStatus, (e) => setError(e.message));
  useEffect(() => void load(), []);

  const test = async () => {
    setBusy("test");
    try {
      const r = await call<{ to: string }>("test", { to: testTo });
      notify(`Test sent to ${r.to}. Check spam too.`);
    } catch (e: any) {
      fail(e.message);
    } finally {
      setBusy("");
    }
  };
  const addSubscribers = async () => {
    setBusy("import");
    try {
      const r = await call<{ found: number }>("import", { text: pasted });
      setPasted("");
      notify(`${r.found} newsletter ${r.found === 1 ? "address" : "addresses"} saved.`);
      await load();
    } catch (e: any) {
      fail(e.message);
    } finally {
      setBusy("");
    }
  };
  const send = async () => {
    setAsking(false);
    setBusy("send");
    let total = 0;
    try {
      for (;;) {
        const r = await call<{ sent: number; failed: number; left: number; limited: boolean }>("send");
        total += r.sent;
        setProgress(total);
        if (r.failed) throw new Error(`${plural(total, "email")} sent, then the mailbox refused some. Wait an hour, then press Send again: nobody gets it twice.`);
        if (r.limited) {
          notify(`${plural(total, "email")} sent. That is today’s limit: come back tomorrow for the other ${r.left}.`);
          break;
        }
        if (!r.left || !r.sent) {
          notify(`${plural(total, "email")} sent.`);
          break;
        }
      }
    } catch (e: any) {
      fail(e.message);
    } finally {
      setBusy("");
      setProgress(0);
      await load();
    }
  };

  return (
    <section className="bg-white border border-[#e4e4e4] p-5 sm:p-6 mt-6">
      <h2 className="font-display font-bold text-lg">Email everyone: Mehak Ali Live</h2>
      <p className="text-[15px] text-[#555] mt-1.5 max-w-3xl">
        One email each to past buyers, newsletter subscribers, Jazba Entertainment’s followers and everyone else with an account. People who unsubscribed, or already have a Mehak Ali ticket, are left out.
      </p>
      {error && <p className="text-[15px] text-[#a33] mt-4">{error}</p>}
      {!status && !error && <p className="text-[15px] text-[#555] mt-4">Counting people…</p>}
      {status && (
        <>
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 max-w-[620px]">
            {([["Past buyers", status.groups.buyer], ["Newsletter", status.groups.newsletter], ["Followers", status.groups.follower], ["Other accounts", status.groups.account]] as const).map(([label, n]) => (
              <div key={label} className="bg-[#f7f7f7] p-3">
                <dt className="text-[13px] text-[#555]">{label}</dt>
                <dd className="font-bold text-xl">{n.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
          <p className="text-[13px] text-[#555] mt-2">Someone in more than one group is counted once.</p>
          <label className="block mt-5 max-w-[620px]">
            <span className="text-sm font-bold block mb-1.5">Add earlier newsletter sign-ups</span>
            <textarea className={`${inputCls} min-h-[90px]`} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Paste the addresses from your “New newsletter subscriber” emails" />
            <span className="text-[13px] text-[#555] block mt-1.5">Only people who signed up themselves. New sign-ups on the site are added automatically.</span>
          </label>
          <button type="button" className={`${btnOutline} mt-3`} disabled={!!busy || !pasted.includes("@")} onClick={addSubscribers}>{busy === "import" ? "Adding…" : "Add to newsletter list"}</button>
          <p className="text-[15px] mt-5"><strong>{people(status.left)}</strong> still to email{status.sent > 0 && <>, {status.sent} already sent</>}. Up to {status.dailyLimit} go out in 24 hours, so ticket emails keep arriving.</p>
          <p className="text-[15px] mt-1">Subject: <strong>{status.subject}</strong></p>
          <iframe title="Email preview" srcDoc={status.html} sandbox="" className="w-full max-w-[620px] h-[520px] border border-[#e4e4e4] mt-4 bg-white" />
          <label className="block mt-5 max-w-[620px]">
            <span className="text-sm font-bold block mb-1.5">Send the test to</span>
            <input type="email" className={inputCls} value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder={status.testTo} />
          </label>
          <div className="flex flex-wrap gap-2 mt-3">
            <button type="button" className={btnOutline} disabled={!!busy} onClick={test}>{busy === "test" ? "Sending test…" : "Send test"}</button>
            {!asking && (
              <button type="button" className={btnPrimary} disabled={!!busy || !status.left} onClick={() => setAsking(true)}>
                {busy === "send" ? `Sending… ${progress} sent` : "Send to everyone"}
              </button>
            )}
          </div>
          {busy === "send" && <p className="text-[13px] text-[#555] mt-3">Keep this page open until it finishes.</p>}
          {asking && (
            <div className="mt-4 p-4 bg-[#f7f7f7]" role="alertdialog" aria-label="Confirm sending">
              <p className="text-[15px] font-bold">Email {people(Math.min(status.left, Math.max(0, status.dailyLimit - status.today)))} now? This can’t be undone.</p>
              <div className="flex gap-2 mt-3">
                <button type="button" className={btnPrimary} onClick={send}>Yes, send</button>
                <button type="button" className={btnOutline} onClick={() => setAsking(false)}>Cancel</button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
