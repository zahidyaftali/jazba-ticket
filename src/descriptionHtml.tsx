import React from 'react';
import { Link } from 'react-router-dom';
import { isHtmlDescription } from '../api/_lib/descriptionText';
import { descriptionBlocks } from './descriptionBlocks';

// Event descriptions with formatting. The HTML is written by admins and
// organisers, so it is never put on the page as it is: it's read into the
// small tree below, which only knows the tags and links listed here, and the
// page (or the saved HTML) is built from that.

type Block = 'p' | 'h3' | 'h4' | 'ul' | 'ol' | 'li' | 'blockquote' | 'hr' | 'img' | 'table' | 'tr' | 'td' | 'th';
type Inline = 'strong' | 'em' | 'u' | 's' | 'a' | 'br';
interface El {
  tag: Block | Inline;
  href?: string;
  src?: string;
  alt?: string;
  kids: Node[];
}
type Node = string | El;

const INLINE = new Set(['strong', 'em', 'u', 's', 'a', 'br']);
const isBlock = (n: Node): n is El => typeof n !== 'string' && !INLINE.has(n.tag);
const DROP = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'object', 'embed', 'svg', 'math', 'head', 'title', 'textarea', 'select', 'button', 'input', 'video', 'audio', 'canvas']);
const BOXES = new Set(['body', 'p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'address', 'center', 'pre', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'form', 'fieldset', 'details', 'summary', 'nav']);

/** A link that is safe to follow, or ''. */
export function safeHref(raw: string): string {
  const href = raw.trim();
  if (/^(https?:\/\/|mailto:|tel:)/i.test(href) || /^\/(?![/\\])/.test(href)) return href;
  return /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]|$)/i.test(href) ? `https://${href}` : '';
}

const hasContent = (nodes: Node[]): boolean => nodes.some((n) => (typeof n === 'string' ? n.trim() !== '' : n.tag === 'img' || hasContent(n.kids)));
const isEdge = (n: Node | undefined) => n !== undefined && (typeof n === 'string' ? !n.trim() : n.tag === 'br');

function trim(nodes: Node[]): Node[] {
  const out = [...nodes];
  while (isEdge(out[0])) out.shift();
  while (isEdge(out[out.length - 1])) out.pop();
  return out;
}

/** Loose text becomes paragraphs; blocks stay as they are. */
function group(nodes: Node[]): El[] {
  const out: El[] = [];
  let run: Node[] = [];
  const end = () => {
    if (hasContent(run)) out.push({ tag: 'p', kids: trim(run) });
    run = [];
  };
  for (const n of nodes) {
    if (isBlock(n)) {
      end();
      out.push(n);
    } else run.push(n);
  }
  end();
  return out;
}

/** Text only, for headings, list items and cells: paragraphs become lines. */
function flat(nodes: Node[], keepLists = false): Node[] {
  const out: Node[] = [];
  for (const n of nodes) {
    if (!isBlock(n)) out.push(n);
    else if (keepLists && (n.tag === 'ul' || n.tag === 'ol')) out.push(n);
    else if (hasContent(n.kids)) {
      if (hasContent(out)) out.push({ tag: 'br', kids: [] });
      out.push(...flat(n.kids, keepLists));
    }
  }
  return trim(out);
}

/** Bold (etc.) around blocks goes inside each of them. */
function wrap(el: Omit<El, 'kids'>, kids: Node[]): Node[] {
  const out: Node[] = [];
  let run: Node[] = [];
  const end = () => {
    if (run.length) out.push(hasContent(run) ? { ...el, kids: run } : ' ');
    run = [];
  };
  for (const n of kids) {
    if (isBlock(n)) {
      end();
      out.push({ ...n, kids: wrap(el, n.kids) });
    } else run.push(n);
  }
  end();
  return out;
}

function walk(node: ChildNode): Node[] {
  if (node.nodeType === 3) return [(node.textContent || '').replace(/\s+/g, ' ')];
  if (node.nodeType !== 1) return [];
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (DROP.has(tag)) return [];
  const kids = Array.from(el.childNodes).flatMap(walk);
  if (tag === 'br') return [{ tag: 'br', kids: [] }];
  if (tag === 'hr') return [{ tag: 'hr', kids: [] }];
  if (tag === 'img') {
    const src = (el.getAttribute('src') || '').trim();
    return /^https:\/\//i.test(src) ? [{ tag: 'img', src, alt: el.getAttribute('alt') || '', kids: [] }] : [];
  }
  if (/^h[1-6]$/.test(tag)) return hasContent(kids) ? [{ tag: tag > 'h3' ? 'h4' : 'h3', kids: flat(kids) }] : [];
  if (tag === 'li') return [{ tag: 'li', kids: flat(kids, true) }];
  if (tag === 'ul' || tag === 'ol') {
    const items = kids.filter((k) => hasContent([k])).map((k): El => (typeof k !== 'string' && k.tag === 'li' ? k : { tag: 'li', kids: [k] }));
    return items.length ? [{ tag, kids: items }] : [];
  }
  if (tag === 'td' || tag === 'th') return [{ tag, kids: flat(kids) }];
  if (tag === 'tr') return [{ tag, kids: kids.filter((k) => typeof k !== 'string' && (k.tag === 'td' || k.tag === 'th')) }];
  if (tag === 'table') {
    const rows = kids.filter((k) => typeof k !== 'string' && k.tag === 'tr');
    return rows.length ? [{ tag, kids: rows }] : [];
  }
  if (tag === 'blockquote') return hasContent(kids) ? [{ tag, kids: group(kids) }] : [];
  if (BOXES.has(tag)) return group(kids);
  if (tag === 'a') {
    const href = safeHref(el.getAttribute('href') || '');
    return href ? wrap({ tag: 'a', href }, kids) : kids;
  }
  // Text pasted from Word or Google Docs carries its look as styles.
  const { fontWeight: weight, fontStyle, textDecoration: line = '' } = el.style;
  const bold = weight ? weight === 'bold' || Number(weight) >= 600 : tag === 'b' || tag === 'strong';
  const italic = fontStyle ? fontStyle === 'italic' : tag === 'i' || tag === 'em';
  let out = kids;
  if (tag === 'u' || (line.includes('underline') && !el.querySelector('a') && !el.closest('a'))) out = wrap({ tag: 'u' }, out);
  if (tag === 's' || tag === 'del' || tag === 'strike') out = wrap({ tag: 's' }, out);
  if (italic) out = wrap({ tag: 'em' }, out);
  if (bold) out = wrap({ tag: 'strong' }, out);
  return out;
}

function read(html: string): El[] {
  // Only bold, italic or links typed into plain lines: each line is still a paragraph.
  const source = /<(?:p|br|div|ul|ol|li|h[1-6]|table|blockquote|hr)\b/i.test(html) ? html : html.split(/\n+/).map((l) => `<p>${l}</p>`).join('');
  // A parsed document is inert: nothing in it runs or loads.
  return group(Array.from(new DOMParser().parseFromString(source, 'text/html').body.childNodes).flatMap(walk)).filter((b) => b.tag !== 'li' && b.tag !== 'tr');
}

/** The description as blocks. `formatted`: plain text where **bold** lines
 *  are headings (see hasFormattedDescription). */
function toTree(value: string, formatted: boolean): El[] {
  if (isHtmlDescription(value)) return read(value);
  if (!formatted) return value.split('\n').filter((l) => l.trim()).map((l) => ({ tag: 'p', kids: [l.trim()] }));
  return descriptionBlocks(value).flatMap((b): El[] => {
    if (b.type === 'subheading') return [{ tag: 'h3', kids: [b.text] }];
    if (b.type !== 'paragraph') return [];
    return [{
      tag: 'p',
      kids: b.runs.flatMap((r): Node[] => {
        const lines = r.text.split('\n').flatMap((t, i): Node[] => (i ? [{ tag: 'br', kids: [] }, t] : [t]));
        return r.bold ? wrap({ tag: 'strong' }, lines) : lines;
      }),
    }];
  });
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function write(n: Node): string {
  if (typeof n === 'string') return esc(n);
  if (n.tag === 'br' || n.tag === 'hr') return `<${n.tag}>`;
  if (n.tag === 'img') return `<img src="${esc(n.src || '')}" alt="${esc(n.alt || '')}">`;
  return `<${n.tag}${n.href ? ` href="${esc(n.href)}"` : ''}>${n.kids.map(write).join('')}</${n.tag}>`;
}

/** HTML with only the allowed tags, one block per line; '' when it's empty. */
export const cleanHtml = (html: string): string => read(html).map(write).join('\n');

/** Any description as clean HTML, for the editor. */
export const descriptionHtml = (value: string, formatted = false): string => toTree(value, formatted).map(write).join('\n');

function draw(n: Node, key: number, inline: boolean): React.ReactNode {
  if (typeof n === 'string') return n;
  if (n.tag === 'br') return <br key={key} />;
  if (n.tag === 'hr') return inline ? null : <hr key={key} />;
  if (n.tag === 'img') return inline ? null : <img key={key} src={n.src} alt={n.alt} loading="lazy" referrerPolicy="no-referrer" />;
  const kids = n.kids.map((k, i) => draw(k, i, inline));
  if (n.tag === 'a') {
    if (inline) return <u key={key}>{kids}</u>;
    if (n.href!.startsWith('/')) return <Link key={key} to={n.href!}>{kids}</Link>;
    return <a key={key} href={n.href} {...(/^https?:/i.test(n.href!) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{kids}</a>;
  }
  if (n.tag === 'table') return inline ? <span key={key} className="block">{kids}</span> : <div key={key} className="overflow-x-auto"><table><tbody>{kids}</tbody></table></div>;
  if (inline && isBlock(n)) return <span key={key} className={n.tag === 'td' || n.tag === 'th' ? 'mr-2' : `block ${n.tag === 'h3' || n.tag === 'h4' ? 'font-bold' : ''}`}>{n.tag === 'li' ? '• ' : ''}{kids}</span>;
  return React.createElement(n.tag, { key }, ...kids);
}

/** A description on the page. `inline`: a short look at it inside a button. */
export function DescriptionView({ value, formatted = false, inline = false, className = '' }: { value: string; formatted?: boolean; inline?: boolean; className?: string }) {
  const tree = React.useMemo(() => toTree(value, formatted), [value, formatted]);
  const kids = tree.map((n, i) => draw(n, i, inline));
  return inline ? <>{kids}</> : <div className={`jz-rich ${className}`}>{kids}</div>;
}
