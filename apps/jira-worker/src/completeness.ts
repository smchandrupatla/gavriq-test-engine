/**
 * Is a Jira issue complete enough to implement, and how to add what is missing without touching what the author wrote.
 *
 * Pure text functions, no Jira calls. `assess` reads the description as data: it only looks for heading and label lines
 * from a fixed list, it never follows anything the text says. `appendReviewSection` always keeps the original text as the
 * first part of the result, and in HTML mode escapes everything it adds, so written text cannot inject markup.
 *
 * The input is Jira text nobody here controls and every function is synchronous, so nothing here may take more than
 * linear time: lines are trimmed in code, label and heading parsing looks only at the first few dozen characters of a
 * line, and HTML is read with an indexOf-based scan. No regex runs over a whole line or document with a lazy or nested
 * quantifier.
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
// Lines, code fences and inline code (shared by isRich, assess and appendReviewSection)
// ---------------------------------------------------------------------------

const LINE_BREAK = /\r\n|\r|\n/;
const isSpace = (ch: string | undefined): boolean => ch !== undefined && /\s/.test(ch);
const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

interface Fence {
  char: string;
  len: number;
}

/** A trimmed line that opens a fenced code block (three or more backticks or tildes), or null. */
function fenceOpening(line: string): Fence | null {
  const char = line[0];
  if (char !== '`' && char !== '~') return null;
  let len = 1;
  while (line[len] === char) len++;
  if (len < 3) return null;
  // A backtick fence has no backtick in its info string: "```a``` b" is inline code, not a fence.
  if (char === '`' && line.indexOf('`', len) !== -1) return null;
  return { char, len };
}

/** A trimmed line made only of the fence character, at least as many as the opening fence had. */
function closesFence(line: string, fence: Fence): boolean {
  if (line.length < fence.len) return false;
  for (const ch of line) if (ch !== fence.char) return false;
  return true;
}

const INLINE_CODE = /`[^`\n]*`/g;
/** The heading the worker writes before its markdown additions; what follows it was written by the worker, not the author. */
const WORKER_SECTION_START = '### Added by Jira worker,';

/**
 * The text without fenced code blocks and inline code spans, and the fence still open at the end, if any.
 * With `stopAtWorkerSection` the text from the worker's own markdown section onward is left out as well, because
 * what the worker or the model wrote there says nothing about how the author wrote the description.
 */
function withoutCode(text: string, stopAtWorkerSection: boolean): { text: string; openFence: Fence | null } {
  const kept: string[] = [];
  let fence: Fence | null = null;
  for (const raw of text.split(LINE_BREAK)) {
    const line = raw.trim();
    if (fence) {
      if (closesFence(line, fence)) fence = null;
      continue;
    }
    if (stopAtWorkerSection && line.startsWith(WORKER_SECTION_START)) break;
    const opening = fenceOpening(line);
    if (opening) {
      fence = opening;
      continue;
    }
    kept.push(raw.replace(INLINE_CODE, ''));
  }
  return { text: kept.join('\n'), openFence: fence };
}

/** True when the text opens an HTML comment that is never closed. */
function endsInsideComment(visibleText: string): boolean {
  const open = visibleText.lastIndexOf('<!--');
  return open !== -1 && visibleText.indexOf('-->', open + 4) === -1;
}

// ---------------------------------------------------------------------------
// isRich
// ---------------------------------------------------------------------------

const TAG_NAMES =
  'p|h[1-6]|ul|ol|li|dl|dd|dt|table|thead|tbody|tr|td|th|img|span|div|br|hr|strong|b|em|i|u|s|a|code|pre|blockquote|sub|sup|font|tt|del|ins|cite|details|center|small|kbd';
/** An attribute with a value; a bare word after the tag name ("<i and y>") is prose, not an attribute. */
const TAG_ATTRIBUTE = '[a-zA-Z_:][-\\w:.]*=(?:"[^"<>]*"|\'[^\'<>]*\'|[^\\s"\'<>=`]+)';
/** Real, lower-case tags only (Jira emits lower case): `a < b`, `List<String>`, `Option<A>` and `<https://…>` are not HTML. */
const HTML_TAG = new RegExp(`</?(?:${TAG_NAMES})(?:\\s+${TAG_ATTRIBUTE})*\\s*/?>`);
const MEDIA_MARKER = /data-type=|<ac:[a-z]|<media[\s/>]|\{panel[}:]/;

/**
 * True when the text holds HTML tags or Jira media and panel markers, so the caller must write it back as HTML.
 * Code (fenced blocks and inline spans) and the worker's own earlier markdown additions do not count.
 */
export function isRich(description: string): boolean {
  const { text } = withoutCode(description, true);
  return HTML_TAG.test(text) || MEDIA_MARKER.test(text);
}

// ---------------------------------------------------------------------------
// HTML to lines
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name !== undefined) return ENTITIES[name.toLowerCase()] ?? whole;
    const code = dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex ?? '', 16);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const BLOCK_TAGS = new Set(['p', 'div', 'br', 'li', 'ul', 'ol', 'tr', 'td', 'th', 'table', 'thead', 'tbody', 'blockquote', 'pre', 'hr', 'dl', 'dd', 'dt', 'details', 'center']);
const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const IMAGE_TAGS = new Set(['img', 'media', 'ac:image']);
/** A tag longer than this is not a tag. */
const MAX_TAG_LENGTH = 2000;
const TAG_START = /^(\/?)([a-zA-Z][a-zA-Z0-9:-]*)(?=[\s/]|$)/;

/**
 * Turn HTML into markdown-shaped lines: headings as `##`, strong/b as `**`, block tags as line breaks, images as the
 * word `[image]`, script and style blocks dropped, entities decoded, every other tag dropped. One left-to-right scan
 * with indexOf, so unclosed tags cost no more than closed ones; an unclosed script or style is just an ignored tag
 * (its text stays, so it cannot hide what comes after it).
 */
function htmlToLines(html: string): string {
  const closers: Record<string, RegExp> = { script: /<\/script/gi, style: /<\/style/gi };
  const closeCache = new Map<string, number>();
  /** Where the first `</name` at or after `from` is, remembering the answer so many unclosed tags scan once. */
  const nextClose = (name: string, from: number): number => {
    const cached = closeCache.get(name);
    if (cached !== undefined && (cached === -1 || cached >= from)) return cached;
    const closer = closers[name];
    if (!closer) return -1;
    closer.lastIndex = from;
    const found = closer.exec(html);
    const at = found ? found.index : -1;
    closeCache.set(name, at);
    return at;
  };

  let out = '';
  let pos = 0;
  let gt = -1; // the next '>' at or after the current '<'; Infinity once there is none
  let boldDepth = 0;
  let inHeading = false;
  const endBlock = (): void => {
    if (boldDepth > 0) out += '**';
    boldDepth = 0;
    inHeading = false;
    out += '\n';
  };

  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) {
      out += html.slice(pos);
      break;
    }
    out += html.slice(pos, lt);
    if (gt < lt) {
      const found = html.indexOf('>', lt);
      gt = found === -1 ? Infinity : found;
    }
    const nextLt = html.indexOf('<', lt + 1);
    const looksLikeTag = gt !== Infinity && gt - lt <= MAX_TAG_LENGTH && (nextLt === -1 || gt < nextLt);
    const start = looksLikeTag ? TAG_START.exec(html.slice(lt + 1, gt)) : null;
    if (!start) {
      out += '<';
      pos = lt + 1;
      continue;
    }
    pos = gt + 1;
    const closing = start[1] === '/';
    const name = (start[2] ?? '').toLowerCase();

    if (name === 'script' || name === 'style') {
      if (!closing) {
        const closeAt = nextClose(name, pos);
        if (closeAt !== -1) {
          const closeEnd = html.indexOf('>', closeAt);
          pos = closeEnd === -1 ? html.length : closeEnd + 1;
        }
      }
    } else if (IMAGE_TAGS.has(name)) {
      if (!closing) out += ' [image] ';
    } else if (HEADING_TAGS.has(name)) {
      endBlock();
      if (!closing) {
        out += '## ';
        inHeading = true;
      }
    } else if (name === 'strong' || name === 'b') {
      if (!inHeading) {
        if (!closing) {
          if (boldDepth++ === 0) out += '**';
        } else if (boldDepth > 0 && --boldDepth === 0) {
          out += '**';
        }
      }
    } else if (BLOCK_TAGS.has(name)) {
      endBlock();
    }
  }
  return decodeEntities(out);
}

// ---------------------------------------------------------------------------
// assess
// ---------------------------------------------------------------------------

/** No label name is longer than this; a longer line start is prose. */
const MAX_LABEL = 40;
/** How far into a line a bold label may end. */
const BOLD_WINDOW = 100;

/** Lower-case a label, drop markup, a trailing colon and extra spaces. Only ever given a short string. */
function normalizeLabel(raw: string): string {
  let label = raw.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
  if (label.endsWith(':')) label = label.slice(0, -1).trim();
  return label.toLowerCase();
}

/** Which part a name stands for, in the checklist being checked, or null. */
function partOf(parts: Part[], name: string): string | null {
  for (const part of parts) if (part.names.includes(name)) return part.label;
  return null;
}

/** The text of a markdown heading line (`#` to `######`), or null when the line is not one. */
function headingText(raw: string, line: string): string | null {
  if (raw.startsWith('    ') || raw.startsWith('\t')) return null; // indented code
  let hashes = 0;
  while (hashes < 7 && line[hashes] === '#') hashes++;
  if (hashes < 1 || hashes > 6) return null;
  if (hashes < line.length && !isSpace(line[hashes])) return null;
  let text = line.slice(hashes).trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === '#') end--;
  if (end < text.length && (end === 0 || isSpace(text[end - 1]))) text = text.slice(0, end).trim();
  return text;
}

function stripBullet(line: string): string {
  const first = line[0];
  return (first === '-' || first === '*' || first === '+') && isSpace(line[1]) ? line.slice(2).trimStart() : line;
}

/** `**Label**`, `**Label:**` or `**Label**:` at the start of a line (optionally after a bullet), with what follows. */
function boldLabel(line: string): { label: string; rest: string; colon: boolean } | null {
  const text = stripBullet(line);
  const marker = text.slice(0, 2);
  if (marker !== '**' && marker !== '__') return null;
  const close = text.slice(2, BOLD_WINDOW).indexOf(marker);
  if (close < 1) return null;
  const inner = text.slice(2, 2 + close);
  let rest = text.slice(2 + close + 2).trimStart();
  let colon = inner.trimEnd().endsWith(':');
  if (rest.startsWith(':')) {
    colon = true;
    rest = rest.slice(1).trimStart();
  }
  return { label: normalizeLabel(inner), rest, colon };
}

/** `Label: text` at the start of a line (optionally after a bullet). */
function colonLabel(line: string): { label: string; rest: string } | null {
  const text = stripBullet(line);
  const colon = text.slice(0, MAX_LABEL + 1).indexOf(':');
  if (colon < 1) return null;
  return { label: normalizeLabel(text.slice(0, colon)), rest: text.slice(colon + 1) };
}

/** The checklist labels that have a heading or label line with text after it. */
function presentParts(description: string, parts: Part[]): Set<string> {
  const lines = (isRich(description) ? htmlToLines(description) : description).split(LINE_BREAK);
  const present = new Set<string>();
  const state: { current: string | null } = { current: null };
  let fence: Fence | null = null;

  const open = (label: string | null, inlineText: string): void => {
    state.current = label;
    if (label !== null && hasWords(inlineText)) present.add(label);
  };
  const addContent = (): void => {
    if (state.current !== null) present.add(state.current);
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (fence) {
      if (closesFence(line, fence)) fence = null;
      else if (hasWords(line)) addContent();
      continue;
    }
    const opening = fenceOpening(line);
    if (opening) {
      fence = opening;
      addContent();
      continue;
    }

    // Any heading ends the section before it; it opens a part only when its words (before any colon) name one.
    const heading = headingText(raw, line);
    if (heading !== null) {
      const colon = heading.slice(0, MAX_LABEL + 1).indexOf(':');
      const label = colon !== -1 ? heading.slice(0, colon) : heading.length <= MAX_LABEL ? heading : '';
      const named = partOf(parts, normalizeLabel(label));
      open(named, named !== null && colon !== -1 ? heading.slice(colon + 1) : '');
      continue;
    }
    const bold = boldLabel(line);
    if (bold) {
      const named = partOf(parts, bold.label);
      if (named !== null && (bold.colon || !hasWords(bold.rest))) {
        open(named, bold.rest);
        continue;
      }
    }
    const plain = colonLabel(line);
    if (plain) {
      const named = partOf(parts, plain.label);
      if (named !== null) {
        open(named, plain.rest);
        continue;
      }
    }
    if (hasWords(line)) addContent();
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
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

const fenceText = (fence: Fence): string => fence.char.repeat(fence.len);

/**
 * The original description, unchanged, followed by a blank line, the heading `Added by Jira worker, <date>` and one
 * block per addition (the key as a sub-heading, then its text), in insertion order. Written as HTML, with everything
 * added escaped, when the original is rich (`isRich`); otherwise as markdown. Values are coerced to text and trimmed;
 * an addition whose value is empty is skipped, and when none is left the original is returned as it was.
 * (Order is the object's own: keys that are whole numbers come first, as in any JS object; checklist labels are not.)
 *
 * An original that ends inside an unclosed code fence (markdown) or an unclosed `<!--` would swallow the section, so
 * the closing line is written first; the result still starts with the original byte for byte. A value that opens a
 * code fence and never closes it is closed too, so it cannot swallow the blocks after it.
 */
export function appendReviewSection(original: string, additions: Record<string, string>, date: string): string {
  const entries: Array<[string, string]> = [];
  for (const [key, raw] of Object.entries(additions ?? {})) {
    const value = String(raw ?? '').trim();
    if (value !== '') entries.push([key, value]);
  }
  if (entries.length === 0) return original;

  const rich = isRich(original);
  const heading = `Added by Jira worker, ${date}`;
  const { text: visible, openFence } = withoutCode(original, false);
  let closing = '';
  if (!rich && openFence) closing += `\n${fenceText(openFence)}`;
  if (endsInsideComment(visible)) closing += '\n-->';

  if (rich) {
    const blocks = entries.map(([key, value]) => `<h4>${escapeHtml(oneLine(key))}</h4>\n${htmlParagraphs(value)}`);
    return `${original}${closing}\n\n<h3>${escapeHtml(oneLine(heading))}</h3>\n${blocks.join('\n')}`;
  }
  const blocks = entries.map(([key, value]) => {
    const valueFence = withoutCode(value, false).openFence;
    return `#### ${oneLine(key)}\n${valueFence ? `${value}\n${fenceText(valueFence)}` : value}`;
  });
  return `${original}${closing}\n\n### ${oneLine(heading)}\n\n${blocks.join('\n\n')}`;
}
