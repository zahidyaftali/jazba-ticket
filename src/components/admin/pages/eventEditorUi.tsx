import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, ExternalLink, ImagePlus, Images, Loader2, Lock, Pencil, Plus } from "lucide-react";
import { MediaPicker, useUploader } from "../media/MediaPicker";
import type { MediaFolder } from "../../../services/adminMediaService";
import { btnOutline } from "../ui";

// The parts of the event editor (EventsPage.tsx): the steps on the left,
// cards that show the page and open to edit, and the save bar.

export const editInput =
  "w-full bg-[#f4f4f4] focus:bg-white px-3.5 py-3 text-[15px] text-black placeholder-[#9a9a9a] border border-[#cfcfcf] outline-none focus:border-black transition-colors";

/** A field with a plain, readable label. `group`: holds buttons, not one input. */
export function F({ label, hint, group, className = "", children }: { label: string; hint?: React.ReactNode; group?: boolean; className?: string; children: React.ReactNode }) {
  const Tag = group ? "div" : "label";
  return (
    <Tag className={`block ${className}`}>
      <span className="block text-[13px] font-bold text-black mb-1.5">{label}</span>
      {children}
      {hint && <span className="block text-xs text-[#666] mt-1.5 leading-relaxed">{hint}</span>}
    </Tag>
  );
}

/** Shows a part of the event page as buyers see it; click it to edit. */
export function EditCard({
  title, open, onOpen, onDone, summary, children,
}: {
  title: string;
  open: boolean;
  onOpen: () => void;
  /** Leave out to keep it open (a new event, where everything is filled in). */
  onDone?: () => void;
  summary: React.ReactNode;
  children: React.ReactNode;
}) {
  if (!open) {
    return (
      <button type="button" onClick={onOpen} aria-label={`Edit: ${title}`} className="group w-full text-left bg-white border border-[#e4e4e4] hover:border-black p-6 flex items-start gap-5 cursor-pointer transition-colors">
        <span className="min-w-0 flex-1 block">{summary}</span>
        <span className="w-9 h-9 shrink-0 bg-[#f2f2f2] group-hover:bg-[#ffed00] flex items-center justify-center transition-colors"><Pencil className="w-4 h-4" /></span>
      </button>
    );
  }
  return (
    <section aria-label={title} className="bg-white border-2 border-black p-6 space-y-5">
      <h3 className="font-display font-bold text-xl">{title}</h3>
      {children}
      {onDone && <button type="button" onClick={onDone} className={btnOutline}>Done</button>}
    </section>
  );
}

/** One optional section of the event page: a line that opens to edit. */
export function OptionalSection({
  icon: Icon, title, note, count, open, onToggle, children,
}: {
  icon: React.ElementType;
  title: string;
  /** What it's for, shown while it's empty. */
  note: string;
  /** What it holds now, e.g. "3 performers" ('' = empty: hidden on the page). */
  count: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className={open ? "bg-[#fafafa]" : ""}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="w-full flex items-center gap-4 px-6 py-4 text-left cursor-pointer hover:bg-[#fafafa]">
        <Icon className="w-5 h-5 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold">{title}</span>
          <span className={`block text-[13px] mt-0.5 ${count ? "text-[#2f5d1f] font-bold" : "text-[#666]"}`}>{count || note}</span>
        </span>
        <span className="shrink-0 flex items-center gap-1 text-[13px] font-bold underline underline-offset-4">
          {open ? "Close" : count ? "Edit" : <><Plus className="w-4 h-4" /> Add</>}
        </span>
      </button>
      {open && <div className="px-6 pb-6 pt-1 space-y-4">{children}</div>}
    </div>
  );
}

/** The big cover picture, changed right on it. */
export function CoverCard({ value, isStock = false, folder = "events", onChange }: { value: string; isStock?: boolean; folder?: MediaFolder; onChange: (url: string) => void }) {
  const [picker, setPicker] = useState(false);
  const [link, setLink] = useState(false);
  const [broken, setBroken] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const uploader = useUploader();
  useEffect(() => setBroken(false), [value]);
  const upload = async (files: File[]) => {
    const [item] = await uploader.uploadFiles(files.slice(0, 1), folder);
    if (item) onChange(item.url);
  };
  return (
    <section aria-label="Cover picture" className="bg-white border border-[#e4e4e4]">
      <div
        className="relative aspect-video bg-[#f2f2f2]"
        onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void upload(Array.from(e.dataTransfer.files));
        }}
      >
        {value && !broken ? (
          <img src={value} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className={`w-full h-full object-cover ${isStock ? "opacity-40" : ""}`} />
        ) : null}
        <div className={`absolute flex flex-wrap gap-2 ${value && !isStock && !broken ? "right-4 bottom-4" : "inset-0 items-center justify-center content-center"}`}>
          <button type="button" disabled={uploader.busy} onClick={() => file.current?.click()} className="inline-flex items-center gap-2 h-11 px-5 bg-black text-white text-sm font-bold cursor-pointer hover:bg-neutral-800 disabled:opacity-60">
            {uploader.busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImagePlus className="w-4 h-4" />}
            {uploader.busy ? "Uploading…" : isStock || !value || broken ? "Upload your cover picture" : "Change picture"}
          </button>
          <button type="button" onClick={() => setPicker(true)} className="inline-flex items-center gap-2 h-11 px-5 bg-white border border-black text-sm font-bold cursor-pointer hover:bg-[#f7f7f7]">
            <Images className="w-4 h-4" /> Library
          </button>
        </div>
      </div>
      <div className="px-6 py-3.5 text-[13px] text-[#666] flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <span>{broken ? "This picture can’t be loaded. Choose another." : isStock ? "This is a stock photo. Add your own: 1600 × 900 px looks best." : "1600 × 900 px looks best. Keep text away from the edges."}</span>
        <button type="button" onClick={() => setLink((v) => !v)} className="font-bold text-black underline underline-offset-4 cursor-pointer">Use a link</button>
      </div>
      {link && (
        <div className="px-6 pb-5">
          <F label="Picture link"><input className={editInput} value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://…" /></F>
        </div>
      )}
      <input
        ref={file}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const files = Array.from<File>(e.target.files || []);
          e.target.value = "";
          void upload(files);
        }}
      />
      {picker && (
        <MediaPicker
          folder={folder}
          onClose={() => setPicker(false)}
          onSelect={(urls) => {
            if (urls[0]) onChange(urls[0]);
            setPicker(false);
          }}
        />
      )}
    </section>
  );
}

/** One of a few big choices. */
export function ChoiceCard({ checked, onSelect, title, note, icon: Icon }: { checked: boolean; onSelect: () => void; title: string; note: string; icon?: React.ElementType }) {
  return (
    <button type="button" role="radio" aria-checked={checked} onClick={onSelect} className={`w-full text-left p-5 border-2 bg-white flex items-start gap-4 cursor-pointer transition-colors ${checked ? "border-black" : "border-[#e4e4e4] hover:border-[#8a8a8a]"}`}>
      <span className={`mt-0.5 w-5 h-5 rounded-full border-2 shrink-0 flex items-center justify-center ${checked ? "border-black" : "border-[#b5b5b5]"}`}>{checked && <span className="w-2.5 h-2.5 rounded-full bg-black" />}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-bold">{title}</span>
        <span className="block text-[13px] text-[#666] mt-1 leading-relaxed">{note}</span>
      </span>
      {Icon && <Icon className="w-6 h-6 shrink-0" />}
    </button>
  );
}

export interface RailStep {
  id: string;
  label: string;
  /** Where this step stands, in a few words. */
  note: string;
  done: boolean;
  locked: boolean;
}

/** The event and its steps, beside the page (above it on small screens). */
export function StepRail({
  title, when, status, live, viewHref, steps, current, onStep, onBack, backLabel,
}: {
  title: string;
  when: string;
  status: string;
  live: boolean;
  viewHref: string;
  steps: RailStep[];
  current: string;
  onStep: (id: string) => void;
  onBack: () => void;
  backLabel: string;
}) {
  return (
    <aside className="lg:w-[264px] shrink-0 lg:sticky lg:top-24">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-2 text-[13px] font-bold text-[#666] hover:text-black cursor-pointer mb-4">
        <ArrowLeft className="w-4 h-4" /> {backLabel}
      </button>
      <div className="bg-white border border-[#e4e4e4]">
        <div className="p-5 border-b border-[#e4e4e4]">
          <span className="inline-flex items-center gap-2 text-xs font-bold"><span className={`w-2 h-2 rounded-full ${live ? "bg-[#5b9a3c]" : "bg-[#b5b5b5]"}`} /> {status}</span>
          <h2 className="font-display font-bold text-lg leading-tight mt-2 break-words line-clamp-3">{title}</h2>
          <p className="text-[13px] text-[#666] mt-1">{when}</p>
          {viewHref && (
            <a href={viewHref} target="_blank" rel="noopener noreferrer" title="Opens the saved version of the page" className="inline-flex items-center gap-1.5 text-[13px] font-bold underline underline-offset-4 mt-3">
              {live ? "View event page" : "Preview"} <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
        <nav aria-label="Steps" className="flex lg:block">
          {steps.map((s, i) => {
            const on = current === s.id;
            return (
              <button
                key={s.id}
                type="button"
                disabled={s.locked}
                aria-current={on ? "step" : undefined}
                title={s.locked ? "Save the event page first" : undefined}
                onClick={() => onStep(s.id)}
                className={`w-full min-w-0 flex flex-col sm:flex-row items-center gap-1.5 sm:gap-3 px-1 sm:px-5 py-3.5 text-center sm:text-left border-b-4 lg:border-b-0 lg:border-l-4 ${on ? "border-[#ffed00] bg-[#f7f7f7]" : "border-transparent"} ${s.locked ? "opacity-45 cursor-not-allowed" : "cursor-pointer hover:bg-[#f7f7f7]"}`}
              >
                <span className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold ${s.done ? "bg-[#ffed00] text-black" : on ? "bg-black text-white" : "bg-[#ececec] text-[#555]"}`}>
                  {s.done ? <Check className="w-4 h-4" /> : s.locked ? <Lock className="w-3.5 h-3.5" /> : i + 1}
                </span>
                <span className="min-w-0">
                  <span className="block text-xs sm:text-sm font-bold whitespace-nowrap">{s.label}</span>
                  <span className="hidden lg:block text-xs text-[#666] truncate">{s.note}</span>
                </span>
              </button>
            );
          })}
        </nav>
      </div>
    </aside>
  );
}

/** The heading of a step. */
export const StepTitle = ({ title, note }: { title: string; note: string }) => (
  <div>
    <h1 className="font-display font-bold text-[28px] leading-tight">{title}</h1>
    <p className="text-[15px] text-[#666] mt-1.5">{note}</p>
  </div>
);

/** What's saved, and the buttons, along the bottom of the editor. */
export function SaveBar({ dirty, saved, children }: { dirty: boolean; saved: boolean; children: React.ReactNode }) {
  return (
    <div className="sticky bottom-0 z-20 -mx-4 sm:-mx-6 lg:-mx-8 -mb-6 lg:-mb-8 bg-white border-t border-[#d9d9d9] px-4 sm:px-6 lg:px-8 py-3.5 flex items-center justify-between gap-3">
      <span role="status" className="text-[13px] font-bold flex items-center gap-2 min-w-0">
        {dirty ? <><span className="w-2 h-2 rounded-full bg-[#e0952b] shrink-0" /> Unsaved changes</> : saved ? <><Check className="w-4 h-4 shrink-0 text-[#2f5d1f]" /> <span className="text-[#666]">All changes saved</span></> : null}
      </span>
      <div className="flex items-center gap-2 sm:gap-3">{children}</div>
    </div>
  );
}

/** Asks before the tab is closed with unsaved changes. */
export function useUnsavedWarning(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [on]);
}
