/**
 * Is a Jira issue complete enough to implement, and how to add what is missing without touching what the author wrote.
 *
 * Pure text functions, no Jira calls. `assess` reads the description as data: it only looks for heading and label lines
 * from a fixed list, it never follows anything the text says. `appendReviewSection` always keeps the original text as the
 * first part of the result, and in HTML mode escapes everything it adds, so written text cannot inject markup.
 */

interface Part {
  label: string;
  /** Lower-case names that count as this part, the label itself first. */
  names: string[];
}

const BUG_PARTS: Part[] = [
  { label: 'Steps to reproduce', names: ['steps to reproduce', 'repro steps', 'reproduction steps', 'steps'] },
  { label: 'Test data', names: ['test data'] },
  { label: 'Expected result', names: ['expected result', 'expected'] },
  { label: 'Actual result', names: ['actual result', 'actual'] },
  { label: 'Where seen', names: ['where seen', 'seen on', 'environment', 'build'] },
  { label: 'Evidence', names: ['evidence', 'screenshots', 'error text', 'logs'] },
];

const STORY_PARTS: Part[] = [
  { label: 'Goal', names: ['goal', 'problem', 'why', 'background'] },
  { label: 'Who it is for', names: ['who it is for', 'audience', 'users', 'persona'] },
  { label: 'Acceptance criteria', names: ['acceptance criteria', 'acceptance', 'definition of done'] },
  { label: 'Scope and non-goals', names: ['scope and non-goals', 'scope', 'non-goals', 'out of scope'] },
  { label: 'Affected screens or APIs', names: ['affected screens or apis', 'affected', 'screens', 'apis'] },
  { label: 'How it will be tested', names: ['how it will be tested', 'test plan', 'testing', 'tests'] },
];

function partsFor(type: string): Part[] {
  return type.trim().toLowerCase() === 'bug' ? BUG_PARTS : STORY_PARTS;
}

/** The parts a description of this type must have, in order. A fresh array each call. */
export function checklistFor(type: string): string[] {
  return partsFor(type).map((part) => part.label);
}

// ---------------------------------------------------------------------------
// isRich
// ---------------------------------------------------------------------------

/** Only real tag names: `a < b`, `List<String>` and `<https://…>` are not HTML. */
const HTML_TAG = /<\/?(?:p|h[1-6]|ul|ol|li|table|thead|tbody|tr|td|th|img|span|div|br|hr|strong|b|em|i|u|s|a|code|pre|blockquote|sub|sup|font)(?:\s[^<>]*)?\/?>/i;
const MEDIA_MARKER = /data-type=|<ac:|\{panel|!media|<media\b/i;

/** True when the text holds HTML tags, media or panel markers, so the caller must write it back as HTML. */
export function isRich(description: string): boolean {
  return HTML_TAG.test(description) || MEDIA_MARKER.test(description);
}

// ---------------------------------------------------------------------------
// assess
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name !== undefined) return ENTITIES[name.toLowerCase()] ?? whole;
    const code = dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex ?? '', 16);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const stripTags = (html: string): string => html.replace(/<\/?[a-z][^<>]*>/gi, '');

/** Turn HTML into markdown-shaped lines: headings as `##`, strong/b as `**`, blocks as line breaks, images as a word. */
function htmlToLines(html: string): string {
  const text = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(?:img|media|ac:image)\b[^>]*>/gi, ' [image] ')
    .replace(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi, (_whole, inner: string) => `\n## ${stripTags(inner)}\n`)
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_whole, _tag: string, inner: string) => `**${stripTags(inner)}**`)
    .replace(/<\/?(?:p|div|br|li|ul|ol|tr|td|th|table|thead|tbody|blockquote|pre|hr)\b[^>]*>/gi, '\n');
  return decodeEntities(stripTags(text));
}

/** Lower-case a label, drop markup, a trailing colon and extra spaces. */
function normalizeLabel(raw: string): string {
  return raw.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().replace(/\s*:$/, '').trim().toLowerCase();
}

const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

/** Which part a name stands for, in either checklist, or null. */
function partOf(parts: Part[], name: string): string | null {
  for (const part of parts) if (part.names.includes(name)) return part.label;
  return null;
}

const HEADING_LINE = /^ {0,3}#{1,6}(?:\s+(.*?))?\s*#*\s*$/;
const BOLD_LABEL_LINE = /^\s*(?:[-*+]\s+)?(\*\*|__)(.+?)\1\s*(:?)\s*(.*)$/;
const COLON_LABEL_LINE = /^\s*(?:[-*+]\s+)?([^:\n]{1,40}?)\s*:\s*(.*)$/;
const FENCE_LINE = /^\s*(```|~~~)/;

/** The checklist labels that have a heading or label line with text after it. */
function presentParts(description: string, parts: Part[]): Set<string> {
  const lines = (isRich(description) ? htmlToLines(description) : description).split(/\r\n|\r|\n/);
  const present = new Set<string>();
  let current: string | null = null;
  let inFence = false;

  const open = (label: string | null, inlineText: string): void => {
    current = label;
    if (label !== null && hasWords(inlineText)) present.add(label);
  };

  for (const line of lines) {
    if (FENCE_LINE.test(line)) {
      inFence = !inFence;
      if (current !== null) present.add(current);
      continue;
    }
    if (!inFence) {
      const heading = HEADING_LINE.exec(line);
      if (heading) {
        // Every heading ends the section before it; it opens a part only when its words (before any colon) name one.
        const text = heading[1] ?? '';
        const colon = text.indexOf(':');
        const named = partOf(parts, normalizeLabel(colon === -1 ? text : text.slice(0, colon)));
        open(named, named !== null && colon !== -1 ? text.slice(colon + 1) : '');
        continue;
      }
      const bold = BOLD_LABEL_LINE.exec(line);
      if (bold) {
        const inner = bold[2] ?? '';
        const colonSeen = inner.trimEnd().endsWith(':') || bold[3] === ':';
        const rest = bold[4] ?? '';
        const named = partOf(parts, normalizeLabel(inner));
        if (named !== null && (colonSeen || !hasWords(rest))) {
          open(named, rest);
          continue;
        }
      }
      const colon = COLON_LABEL_LINE.exec(line);
      if (colon) {
        const named = partOf(parts, normalizeLabel(colon[1] ?? ''));
        if (named !== null) {
          open(named, colon[2] ?? '');
          continue;
        }
      }
    }
    if (current !== null && hasWords(line)) present.add(current);
  }
  return present;
}

/** Which checklist parts the description has, and which are missing (checklist labels, in checklist order). */
export function assess(description: string, type: string): { complete: boolean; missing: string[] } {
  const parts = partsFor(type);
  const present = presentParts(description, parts);
  const missing = parts.map((part) => part.label).filter((label) => !present.has(label));
  return { complete: missing.length === 0, missing };
}

// ---------------------------------------------------------------------------
// appendReviewSection
// ---------------------------------------------------------------------------

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** A heading must stay on one line. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

function htmlParagraphs(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

/**
 * The original description, unchanged, followed by a blank line, the heading `Added by Jira worker, <date>` and one
 * block per addition (the key as a sub-heading, then its text), in insertion order. Written as HTML, with everything
 * added escaped, when the original is rich (`isRich`); otherwise as markdown. No additions: the original, as it was.
 * (Order is the object's own: keys that are whole numbers come first, as in any JS object; checklist labels are not.)
 */
export function appendReviewSection(original: string, additions: Record<string, string>, date: string): string {
  const entries = Object.entries(additions);
  if (entries.length === 0) return original;
  const heading = `Added by Jira worker, ${date}`;

  if (isRich(original)) {
    const blocks = entries.map(([key, value]) => `<h4>${escapeHtml(oneLine(key))}</h4>\n${htmlParagraphs(value)}`);
    return `${original}\n\n<h3>${escapeHtml(oneLine(heading))}</h3>\n${blocks.join('\n')}`;
  }
  const blocks = entries.map(([key, value]) => `#### ${oneLine(key)}\n${value.trim()}`);
  return `${original}\n\n### ${oneLine(heading)}\n\n${blocks.join('\n\n')}`;
}
