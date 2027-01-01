import React, { useEffect, useState } from "react";
import { auth } from "../../../firebase";
import { useAdmin } from "../AdminContext";
import { btnOutline, btnPrimary, plural } from "../ui";

interface Status { total: number; sent: number; left: number; today: number; dailyLimit: number; subject: string; html: string; testTo: string }

async function call<T>(action: string): Promise<T> {
  const idToken = await auth.currentUser?.getIdToken();
  const res = await fetch("/api/admin-announce", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken, action }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

/** The Mehak Ali email to everyone who has bought a ticket: look, test, send. */
export default function BuyerEmail() {
  const { notify, fail } = useAdmin();
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "test" | "send">("");
  const [asking, setAsking] = useState(false);
  const [progress, setProgress] = useState(0);
  const load = () => call<Status>("status").then(setStatus, (e) => setError(e.message));
  useEffect(() => void load(), []);

  const test = async () => {
    setBusy("test");
    try {
      await call("test");
      notify(`Test sent to ${status?.testTo}.`);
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
      <h2 className="font-display font-bold text-lg">Email past buyers: Mehak Ali Live</h2>
      <p className="text-[15px] text-[#555] mt-1.5 max-w-3xl">
        One email to each person who has paid for a ticket on the site. People who unsubscribed, or already have a Mehak Ali ticket, are left out.
      </p>
      {error && <p className="text-[15px] text-[#a33] mt-4">{error}</p>}
      {!status && !error && <p className="text-[15px] text-[#555] mt-4">Counting buyers…</p>}
      {status && (
        <>
          <p className="text-[15px] mt-4"><strong>{plural(status.left, "person").replace("persons", "people")}</strong> still to email{status.sent > 0 && <>, {status.sent} already sent</>}. Up to {status.dailyLimit} go out in 24 hours, so ticket emails keep arriving.</p>
          <p className="text-[15px] mt-1">Subject: <strong>{status.subject}</strong></p>
          <iframe title="Email preview" srcDoc={status.html} sandbox="" className="w-full max-w-[620px] h-[520px] border border-[#e4e4e4] mt-4 bg-white" />
          <div className="flex flex-wrap gap-2 mt-5">
            <button type="button" className={btnOutline} disabled={!!busy} onClick={test}>{busy === "test" ? "Sending test…" : "Send me a test"}</button>
            {!asking && (
              <button type="button" className={btnPrimary} disabled={!!busy || !status.left} onClick={() => setAsking(true)}>
                {busy === "send" ? `Sending… ${progress} sent` : "Send to past buyers"}
              </button>
            )}
          </div>
          {busy === "send" && <p className="text-[13px] text-[#555] mt-3">Keep this page open until it finishes.</p>}
          {asking && (
            <div className="mt-4 p-4 bg-[#f7f7f7]" role="alertdialog" aria-label="Confirm sending">
              <p className="text-[15px] font-bold">Email {plural(Math.min(status.left, Math.max(0, status.dailyLimit - status.today)), "person").replace("persons", "people")} now? This can’t be undone.</p>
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
