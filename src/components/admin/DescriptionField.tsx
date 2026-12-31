import React, { useEffect, useRef, useState } from "react";
import { Bold, CodeXml, Heading, Italic, Link2, List, ListOrdered } from "lucide-react";
import { isHtmlDescription } from "../../../api/_lib/descriptionText";
import { cleanHtml, descriptionHtml, safeHref } from "../../descriptionHtml";

const COMMANDS = [
  { id: "bold", label: "Bold", icon: Bold },
  { id: "italic", label: "Italic", icon: Italic },
  { id: "heading", label: "Heading", icon: Heading },
  { id: "insertUnorderedList", label: "Bulleted list", icon: List },
  { id: "insertOrderedList", label: "Numbered list", icon: ListOrdered },
  { id: "link", label: "Link", icon: Link2 },
] as const;
type Command = (typeof COMMANDS)[number]["id"];

/** The event description: type and format it like a document, or switch to
 *  its HTML. Plain descriptions stay plain until something is changed. */
export default function DescriptionField({
  value, onChange, formatted = false, placeholder = "",
}: {
  value: string;
  onChange: (value: string) => void;
  /** Plain text where **bold** lines are headings (hasFormattedDescription). */
  formatted?: boolean;
  placeholder?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  /** What the box holds, so our own changes don't redraw it under the cursor. */
  const held = useRef<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [on, setOn] = useState<Partial<Record<Command, boolean>>>({});
  const [link, setLink] = useState<{ range: Range; href: string } | null>(null);
  const codeOpen = code !== null;

  useEffect(() => {
    if (codeOpen || !box.current || held.current === value) return;
    held.current = value;
    box.current.innerHTML = descriptionHtml(value, formatted) || "<p><br></p>";
  }, [value, codeOpen, formatted]);

  const selection = () => {
    const s = window.getSelection();
    return s?.rangeCount && box.current?.contains(s.getRangeAt(0).commonAncestorContainer) ? s : null;
  };
  const inside = (tag: string) => {
    const n = selection()?.getRangeAt(0).startContainer;
    const hit = (n instanceof Element ? n : n?.parentElement)?.closest(tag);
    return !!hit && !!box.current?.contains(hit) && hit !== box.current;
  };

  useEffect(() => {
    const look = () => {
      if (!selection()) return;
      const is = (c: string) => document.queryCommandState(c);
      setOn({ bold: is("bold"), italic: is("italic"), insertUnorderedList: is("insertUnorderedList"), insertOrderedList: is("insertOrderedList"), heading: inside("h3,h4"), link: inside("a") });
    };
    document.addEventListener("selectionchange", look);
    return () => document.removeEventListener("selectionchange", look);
  }, []);

  const send = () => {
    const html = cleanHtml(box.current!.innerHTML);
    if (html === held.current) return;
    held.current = html;
    onChange(html);
  };
  const exec = (command: string, arg?: string) => {
    document.execCommand("styleWithCSS", false, "false");
    document.execCommand("defaultParagraphSeparator", false, "p");
    document.execCommand(command, false, arg);
  };
  const run = (c: Command) => {
    if (!selection()) box.current!.focus();
    if (c === "link") {
      if (!inside("a")) {
        const s = selection();
        if (s) setLink({ range: s.getRangeAt(0).cloneRange(), href: "" });
        return;
      }
      const range = selection()!.getRangeAt(0);
      if (range.collapsed) {
        const n = range.startContainer;
        range.selectNodeContents((n instanceof Element ? n : n.parentElement!).closest("a")!);
      }
      exec("unlink");
    } else if (c === "heading") exec("formatBlock", inside("h3,h4") ? "p" : "h3");
    else exec(c);
    send();
  };
  const addLink = () => {
    const href = link && safeHref(/^[^\s@/:]+@[^\s@]+\.[^\s@]+$/.test(link.href.trim()) ? `mailto:${link.href.trim()}` : link.href);
    if (!link || !href) return;
    box.current!.focus();
    const s = window.getSelection()!;
    s.removeAllRanges();
    s.addRange(link.range);
    if (link.range.collapsed) {
      const a = document.createElement("a");
      a.href = href;
      a.textContent = link.href.trim();
      exec("insertHTML", a.outerHTML);
    } else exec("createLink", href);
    setLink(null);
    send();
  };
  const paste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const html = e.clipboardData.getData("text/html");
    const text = e.clipboardData.getData("text/plain");
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const clean = html ? cleanHtml(html) : "";
    if (clean) exec("insertHTML", clean.replace(/\n/g, ""));
    else if (lines.length < 2) exec("insertText", text.trim());
    else exec("insertHTML", lines.map((l) => { const p = document.createElement("p"); p.textContent = l; return p.outerHTML; }).join(""));
    send();
  };

  /** Shows what is kept of the typed HTML. */
  const tidy = () => {
    if (code === null || !isHtmlDescription(code)) return;
    const html = cleanHtml(code);
    setCode(html);
    if (html !== value && code === value) onChange(html);
  };
  const toggleCode = () => {
    setLink(null);
    if (code === null) return setCode(descriptionHtml(value, formatted));
    held.current = null;
    setCode(null);
  };

  const btn = (active: boolean) => `h-9 min-w-9 px-2 inline-flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer disabled:opacity-35 disabled:cursor-default ${active ? "bg-black text-white" : "hover:bg-[#ececec]"}`;
  const linkBad = !!link && !!link.href.trim() && !safeHref(link.href) && !link.href.includes("@");
  return (
    <div className="jz-rich-field border border-[#cfcfcf] bg-white focus-within:border-black transition-colors">
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 p-1.5 border-b border-[#e4e4e4]">
        {COMMANDS.map((c) => (
          <button key={c.id} type="button" title={c.label} aria-label={c.label} aria-pressed={!codeOpen && !!on[c.id]} disabled={codeOpen} onMouseDown={(e) => e.preventDefault()} onClick={() => run(c.id)} className={btn(!codeOpen && !!on[c.id])}>
            <c.icon className="w-4 h-4" />
          </button>
        ))}
        <button type="button" title="Edit the HTML" aria-pressed={codeOpen} onClick={toggleCode} className={`${btn(codeOpen)} ml-auto !px-3`}>
          <CodeXml className="w-4 h-4" /> HTML
        </button>
      </div>
      {link && (
        <div className="flex flex-wrap items-center gap-2 p-2 border-b border-[#e4e4e4]">
          <input
            autoFocus
            aria-label="Link address"
            value={link.href}
            onChange={(e) => setLink({ ...link, href: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); addLink(); }
              if (e.key === "Escape") setLink(null);
            }}
            placeholder="https://…"
            className="flex-1 min-w-[180px] h-9 px-3 text-sm border border-[#cfcfcf] outline-none focus:border-black"
          />
          <button type="button" onClick={addLink} className="h-9 px-4 bg-black text-white text-xs font-bold cursor-pointer">Add link</button>
          <button type="button" onClick={() => setLink(null)} className="h-9 px-3 text-xs font-bold cursor-pointer hover:bg-[#ececec]">Cancel</button>
          {linkBad && <span className="w-full text-xs text-[#7a2f2f]">Use a full address, like https://example.com</span>}
        </div>
      )}
      {code !== null ? (
        <textarea
          aria-label="Description HTML"
          spellCheck={false}
          value={code}
          onChange={(e) => { setCode(e.target.value); onChange(e.target.value); }}
          onBlur={tidy}
          placeholder="<p>Your text with <strong>bold</strong> and <em>italic</em>.</p>"
          className="!border-0 block w-full h-72 resize-y p-4 bg-white font-mono text-[13px] leading-relaxed outline-none"
        />
      ) : (
        <div className="relative">
          {!value.trim() && <p aria-hidden className="absolute left-4 right-4 top-4 text-[15px] text-[#767676] pointer-events-none">{placeholder}</p>}
          <div
            ref={box}
            role="textbox"
            aria-multiline="true"
            aria-label="Description"
            contentEditable
            suppressContentEditableWarning
            onFocus={() => document.execCommand("defaultParagraphSeparator", false, "p")}
            onInput={send}
            onPaste={paste}
            onDrop={(e) => e.preventDefault()}
            className="jz-rich min-h-56 max-h-[480px] overflow-y-auto p-4 !text-[15px] outline-none"
          />
        </div>
      )}
      {codeOpen && <p className="px-4 py-2.5 border-t border-[#e4e4e4] text-xs text-[#666]">Text, headings, lists, links, tables and pictures are kept. Scripts, styles and embeds are removed.</p>}
    </div>
  );
}
