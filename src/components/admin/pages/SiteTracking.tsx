import React, { useEffect, useState } from "react";
import { auth } from "../../../firebase";
import type { PublicSiteConfig } from "../../../analytics";
import { useAdmin } from "../AdminContext";
import { btnPrimary, inputCls } from "../ui";

const FIELDS: { key: keyof PublicSiteConfig; label: string; placeholder: string; note: string }[] = [
  { key: "ga4", label: "Google Analytics id", placeholder: "G-AB12CD34EF", note: "Google Analytics, Admin, Data streams, Measurement id." },
  { key: "metaPixel", label: "Meta Pixel id", placeholder: "123456789012345", note: "Meta Events Manager, your pixel, Settings." },
  { key: "walletIssuer", label: "Google Wallet issuer id", placeholder: "3388000000012345678", note: "Google Pay and Wallet Console. Adds a “Google Wallet” button to tickets." },
];

/** Statistics and wallet ids. Leave one empty to switch it off. */
export default function SiteTracking() {
  const { notify, fail } = useAdmin();
  const [form, setForm] = useState<PublicSiteConfig | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch(`/api/site-config?t=${Date.now()}`).then((r) => (r.ok ? r.json() : Promise.reject())).then(setForm, () => fail("The tracking ids couldn’t be loaded."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!form) return null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/site-config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken, config: form }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "That wasn’t saved. Please try again.");
      setForm(data);
      notify("Saved. The site picks it up within a few minutes.");
    } catch (err: any) {
      fail(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} className="bg-white border border-[#e4e4e4] p-5 sm:p-6 mt-6">
      <h2 className="font-display font-bold text-lg">Visitor statistics and Google Wallet</h2>
      <p className="text-[15px] text-[#555] mt-1.5 max-w-3xl">Leave a box empty to keep it off. Visitors are asked about cookies first, and are only counted if they accept.</p>
      <div className="grid md:grid-cols-3 gap-4 mt-5">
        {FIELDS.map((f) => (
          <label key={f.key} className="block">
            <span className="text-sm font-bold block mb-1.5">{f.label}</span>
            <input className={inputCls} value={form[f.key]} placeholder={f.placeholder} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
            <span className="text-[13px] text-[#555] block mt-1.5">{f.note}</span>
          </label>
        ))}
      </div>
      <button type="submit" className={`${btnPrimary} mt-5`} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
    </form>
  );
}
