import React, { useCallback, useEffect, useState } from "react";
import { Loader2, Star } from "lucide-react";
import { auth } from "../../../firebase";
import { useAdmin } from "../AdminContext";
import { Badge, EmptyState, FilterTabs, PageHeader, btnOutline, btnPrimary, fmtDate } from "../ui";

interface Review { id: string; orderId: string; eventTitle: string; rating: number; text: string; name: string; status: "pending" | "approved" | "hidden"; createdAt: string }

async function call(body: Record<string, unknown>) {
  const idToken = await auth.currentUser?.getIdToken();
  const res = await fetch("/api/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, idToken }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "That didn’t work. Please try again.");
  return data;
}

/** Reviews from ticket holders: they show on the site once approved. */
export default function ReviewsPage() {
  const { notify, fail } = useAdmin();
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Review["status"]>("pending");
  const [busy, setBusy] = useState("");
  const load = useCallback(() => {
    setError("");
    call({ action: "list" }).then((d) => setReviews(d.reviews), (e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const decide = async (r: Review, status: "approved" | "hidden") => {
    setBusy(r.id);
    try {
      await call({ action: "decide", id: r.id, status });
      setReviews((all) => (all || []).map((x) => (x.id === r.id ? { ...x, status } : x)));
      notify(status === "approved" ? "Review published. It shows on the site within a few minutes." : "Review hidden.");
    } catch (err: any) {
      fail(err.message);
    } finally {
      setBusy("");
    }
  };

  const list = (reviews || []).filter((r) => r.status === tab);
  const count = (s: Review["status"]) => (reviews || []).filter((r) => r.status === s).length;
  return (
    <div>
      <PageHeader title="Reviews" sub="Only people who bought a ticket can review, after the event. A review shows on the event and organiser pages once you publish it." />
      <div className="bg-white border border-[#e4e4e4]">
        <FilterTabs
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "pending", label: "To check", count: count("pending") },
            { id: "approved", label: "Published", count: count("approved") },
            { id: "hidden", label: "Hidden", count: count("hidden") },
          ]}
        />
        {error ? (
          <div className="py-14 px-4"><EmptyState title="Reviews couldn’t be loaded" sub={error} action={<button type="button" className={btnPrimary} onClick={load}>Try again</button>} /></div>
        ) : !reviews ? (
          <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin" /></div>
        ) : list.length === 0 ? (
          <div className="py-14 px-4"><EmptyState title={tab === "pending" ? "Nothing to check" : "None yet"} sub={tab === "pending" ? "New reviews land here, and we email you when one comes in." : undefined} /></div>
        ) : (
          <ul className="divide-y divide-[#ececec]">
            {list.map((r) => (
              <li key={r.id} className="p-4 sm:p-5 flex flex-col md:flex-row md:items-start gap-4">
                <div className="min-w-0 flex-1">
                  <span className="flex gap-0.5" role="img" aria-label={`${r.rating} out of 5 stars`}>
                    {[1, 2, 3, 4, 5].map((i) => <Star key={i} className={`w-4 h-4 ${i <= r.rating ? "fill-[#ffed00] text-black" : "text-[#c4c4c4]"}`} />)}
                  </span>
                  <p className="text-[15px] mt-2 whitespace-pre-line break-words">{r.text || <span className="text-[#666]">Stars only, no text.</span>}</p>
                  <p className="text-[13px] text-[#555] mt-2">{r.name}, {r.eventTitle}. {fmtDate(r.createdAt)}. Order {r.orderId}.</p>
                </div>
                <div className="flex gap-2 shrink-0 items-center">
                  {busy === r.id ? <Loader2 className="w-5 h-5 animate-spin" /> : (
                    <>
                      {r.status === "approved" && <Badge tone="positive">Published</Badge>}
                      {r.status !== "approved" && <button type="button" className={btnPrimary} onClick={() => decide(r, "approved")}>Publish</button>}
                      {r.status !== "hidden" && <button type="button" className={btnOutline} onClick={() => decide(r, "hidden")}>Hide</button>}
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
