import type { ContentBlock, TextRun } from './types';

/** A line that is bold from end to end: "**EVENT INFORMATION**". */
export function isHeadingLine(line: string): boolean {
  return /^\*\*[^*]+\*\*$/.test(line.trim());
}

/** "Doors open: **6:00 pm**" → text runs, without the asterisks. */
function boldRuns(text: string): TextRun[] {
  return text
    .split(/\*\*([^*]+)\*\*/)
    .map((part, i): TextRun => (i % 2 ? { text: part, bold: true } : { text: part }))
    .filter((run) => run.text);
}

/** An event's description as page blocks: bold lines are headings, a blank
 *  line starts a new paragraph, single line breaks stay. No words change. */
export function descriptionBlocks(description: string): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  for (const part of description.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    let text: string[] = [];
    const endParagraph = () => {
      if (text.length) blocks.push({ type: 'paragraph', runs: boldRuns(text.join('\n')) });
      text = [];
    };
    for (const line of part.split('\n').map((l) => l.trim()).filter(Boolean)) {
      if (isHeadingLine(line)) {
        endParagraph();
        blocks.push({ type: 'subheading', text: line.slice(2, -2).trim() });
      } else {
        text.push(line);
      }
    }
    endParagraph();
  }
  return blocks;
}
