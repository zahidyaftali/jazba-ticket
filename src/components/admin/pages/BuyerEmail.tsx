import React, { useEffect, useState } from "react";
import { auth } from "../../../firebase";
import { Check, CircleAlert, Monitor, Send, Smartphone } from "lucide-react";
import { useAdmin } from "../AdminContext";
import { Badge, btnOutline, btnPrimary, inputCls, plural } from "../ui";

interface Status { total: number; groups: { buyer: number; newsletter: number; follower: number; account: number }; sent: number; left: number; today: number; dailyLimit: number; subject: string; html: string; testTo: string }

const people = (n: number) => (n === 1 ? "1 person" : `${n.toLocaleString()} people`);

async function call<T>(action: string, extra: Record<string, unknown> = {}): Promise<T> {
  const idToken = await auth.currentUser?.getIdToken();
  const res = await fetch("/api/admin-announce", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...extra, idToken, action }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

const card = "bg-white border border-[#e4e4e4]";
const big = "!text-sm !py-3 !px-5";

/** One numbered step: what it is, then its controls. */
function Step({ n, title, sub, children }: { n: number; title: string; sub: string; children: React.ReactNode }) {
  return (
    <section className={`${card} p-5 sm:p-6`}>
      <div className="flex items-start gap-3.5">
        <span className="w-7 h-7 rounded-full bg-black text-[#ffed00] text-[13px] font-bold flex items-center justify-center shrink-0" aria-hidden="true">{n}</span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display font-bold text-lg leading-7 text-black">{title}</h2>
          <p className="text-sm text-[#555] mt-0.5 leading-relaxed">{sub}</p>
        </div>
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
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
  // Stays on the page, unlike the pop-up message: the reason matters.
  const [tested, setTested] = useState<{ ok: boolean; text: string } | null>(null);
  const [phone, setPhone] = useState(false);
  const load = () => call<Status>("status").then(setStatus, (e) => setError(e.message));
  useEffect(() => void load(), []);

  const test = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("test");
    setTested(null);
    try {
      const r = await call<{ to: string }>("test", { to: testTo });
      setTested({ ok: true, text: `Test sent to ${r.to}. It can take a few minutes: check spam and promotions too.` });
    } catch (e: any) {
      setTested({ ok: false, text: e.message });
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

  if (!status) {
    return (
      <div className={`${card} py-16 px-5 text-center`}>
        <p className="text-[15px] text-[#555]">{error || "Counting people…"}</p>
        {error && <button type="button" className={`${btnOutline} ${big} mt-4`} onClick={() => { setError(""); void load(); }}>Try again</button>}
      </div>
    );
  }

  const groups = [
    { label: "Past buyers", n: status.groups.buyer, color: "#ffed00" },
    { label: "Newsletter", n: status.groups.newsletter, color: "#111111" },
    { label: "Followers", n: status.groups.follower, color: "#8a8a8a" },
    { label: "Other accounts", n: status.groups.account, color: "#d2d2d2" },
  ];
  const room = Math.max(0, status.dailyLimit - status.today);
  const now = Math.min(status.left, room);
  const sending = busy === "send";
  // The counts load again only once sending ends, so this stays put.
  const goal = Math.max(1, now);

  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,600px)] gap-5 lg:gap-6 items-start">
      <div className="space-y-5 min-w-0">
        <Step n={1} title="Who gets it" sub="Each person gets one email, even if they are in two groups.">
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <p>
              <span className="font-display font-bold text-[40px] leading-none tabular-nums">{status.total.toLocaleString()}</span>
              <span className="text-[15px] text-[#555] ml-2">{status.total === 1 ? "person" : "people"} in total</span>
            </p>
            {status.sent > 0 && <Badge tone="positive">{status.sent.toLocaleString()} already sent</Badge>}
          </div>
          {status.total > 0 && (
            <div className="flex gap-0.5 h-2.5 rounded-full overflow-hidden mt-4" aria-hidden="true">
              {groups.filter((g) => g.n > 0).map((g) => <span key={g.label} style={{ flexGrow: g.n, flexBasis: 0, minWidth: 4, background: g.color }} />)}
            </div>
          )}
          <dl className="mt-3 divide-y divide-[#ececec]">
            {groups.map((g) => (
              <div key={g.label} className="flex items-center gap-3 py-2.5 text-[15px]">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: g.color }} aria-hidden="true" />
                <dt className="flex-1 text-[#333]">{g.label}</dt>
                <dd className="font-bold tabular-nums">{g.n.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
          <p className="text-[13px] text-[#555] mt-3 leading-relaxed">Left out: people who unsubscribed or turned off event emails, and anyone with a Mehak Ali ticket.</p>
          <details className="mt-4 pt-4 border-t border-[#ececec]">
            <summary className="text-sm font-bold cursor-pointer hover:underline underline-offset-4">Add earlier newsletter sign-ups</summary>
            <label className="block mt-3">
              <span className="text-[13px] text-[#555] block mb-2 leading-relaxed">Paste the addresses from your “New newsletter subscriber” emails. Only people who signed up themselves. New sign-ups are added automatically.</span>
              <textarea className={`${inputCls} min-h-[96px] !text-[15px]`} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={"ayesha@example.com\nbilal@example.com"} />
            </label>
            <button type="button" className={`${btnOutline} ${big} mt-3`} disabled={!!busy || !pasted.includes("@")} onClick={addSubscribers}>{busy === "import" ? "Adding…" : "Add to newsletter"}</button>
          </details>
        </Step>

        <Step n={2} title="Send yourself a test" sub="Open it on your phone and check that the ticket buttons work.">
          <form onSubmit={test} className="flex flex-col sm:flex-row gap-2">
            <input type="email" aria-label="Send the test to" className={`${inputCls} !text-[15px] flex-1 min-w-0`} value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder={status.testTo} />
            <button type="submit" className={`${btnOutline} ${big}`} disabled={!!busy}>{busy === "test" ? "Sending…" : "Send test"}</button>
          </form>
          {tested && (
            <p role="status" className={`flex items-start gap-2 text-sm leading-relaxed mt-3 p-3 rounded-[10px] ${tested.ok ? "bg-[#edf6e8] text-[#2f5d1f]" : "bg-[#f7ecec] text-[#7a2f2f]"}`}>
              {tested.ok ? <Check className="w-4 h-4 shrink-0 mt-0.5" /> : <CircleAlert className="w-4 h-4 shrink-0 mt-0.5" />}
              <span className="min-w-0 break-words">{tested.text}</span>
            </p>
          )}
        </Step>

        <Step n={3} title="Send to everyone" sub={`Up to ${status.dailyLimit} emails go out in 24 hours, so ticket emails keep arriving.`}>
          {sending ? (
            <div role="status">
              <div className="flex justify-between gap-3 text-[15px] font-bold tabular-nums"><span>Sending…</span><span>{progress} of {goal}</span></div>
              <div className="h-2.5 rounded-full bg-[#ececec] overflow-hidden mt-2.5"><div className="h-full bg-[#ffed00] transition-[width] duration-500" style={{ width: `${Math.min(100, (progress / goal) * 100)}%` }} /></div>
              <p className="text-[13px] text-[#555] mt-2.5">Keep this page open until it finishes.</p>
            </div>
          ) : asking ? (
            <div role="alertdialog" aria-label="Confirm sending" className="p-4 rounded-[10px] bg-[#fffbd1]">
              <p className="text-[15px] font-bold">Email {people(now)} now?</p>
              <p className="text-sm text-[#555] mt-1">Once sent, it can’t be undone.</p>
              <div className="flex flex-wrap gap-2 mt-4">
                <button type="button" className={`${btnPrimary} ${big}`} onClick={send}>Yes, send</button>
                <button type="button" autoFocus className={`${btnOutline} ${big}`} onClick={() => setAsking(false)}>Cancel</button>
              </div>
            </div>
          ) : !status.left ? (
            <p className="flex items-center gap-2 text-[15px] font-bold"><Check className="w-4 h-4" /> {status.sent > 0 ? "Everyone on the list has had it." : "There is nobody to email yet."}</p>
          ) : !room ? (
            <p className="text-[15px]"><strong>Today’s limit is reached.</strong> Come back tomorrow for the other {people(status.left)}.</p>
          ) : (
            <>
              <button type="button" className={`${btnPrimary} ${big} w-full sm:w-auto`} disabled={!!busy} onClick={() => setAsking(true)}><Send className="w-4 h-4" /> Send to {people(now)}</button>
              {status.left > now && <p className="text-[13px] text-[#555] mt-3">The other {people(status.left - now)} can be sent to tomorrow.</p>}
            </>
          )}
        </Step>
      </div>

      <section className={`${card} min-w-0 lg:sticky lg:top-20`} aria-label="Email preview">
        <div className="flex items-start justify-between gap-4 p-5 border-b border-[#ececec]">
          <div className="min-w-0">
            <p className="text-[13px] text-[#555]">Jazba Tickets, info@jazbatickets.com</p>
            <h2 className="font-display font-bold text-lg leading-snug mt-0.5">{status.subject}</h2>
          </div>
          <div role="group" aria-label="Preview size" className="hidden sm:flex border border-[#e4e4e4] shrink-0">
            {([[false, Monitor, "Computer"], [true, Smartphone, "Phone"]] as const).map(([on, Icon, label]) => (
              <button key={label} type="button" aria-label={label} title={label} aria-pressed={phone === on} onClick={() => setPhone(on)} className={`w-9 h-8 flex items-center justify-center cursor-pointer ${phone === on ? "bg-black text-[#ffed00]" : "bg-white text-[#555]"}`}><Icon className="w-4 h-4" /></button>
            ))}
          </div>
        </div>
        <div className="p-3 sm:p-4 bg-[#f2f2f2] rounded-b-[12px]">
          <iframe title="Email preview" srcDoc={status.html} sandbox="" className={`block mx-auto w-full h-[520px] lg:h-[calc(100vh-240px)] lg:min-h-[480px] bg-white rounded-[10px] transition-[max-width] duration-300 ${phone ? "max-w-[375px]" : "max-w-[600px]"}`} />
        </div>
      </section>
    </div>
  );
}
