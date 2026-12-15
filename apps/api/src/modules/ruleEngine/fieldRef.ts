/**
 * FieldRef: how a Wave 1 condition points at one field of a message.
 *
 *   { xpath, jsonPath?, fieldId?, alternates?: [xpath], quantifier: any | all | first }
 *
 * A rule reads three shapes of message, and a FieldRef resolves against each:
 *  - a field-keyed payload (what generateBatch() produces: `{ instdAmt: 123, dbtrNm: "..." }`).
 *    The xpath is looked up in the field catalogue of the rule's message type or linked
 *    definition (catalogue.ts stores an XPath per field) to find the key. `fieldId` is kept so
 *    a FieldRef built from a catalogue entry still resolves after a catalogue path changes;
 *  - an XML document. ISO 20022 documents put every element in a default namespace, so the
 *    path is matched by local name only (the `local-name()` style): `Document/FIToFICstmrCdtTrf`
 *    matches `<Document xmlns="urn:iso:...">` and `<ns:FIToFICstmrCdtTrf>` alike;
 *  - a JSON document, through `jsonPath` (an RFC 9535 subset, see jsonPathValues()).
 *
 * Repeating elements (several CdtTrfTxInf, IntrmyAgt1..3) give a list of values. The quantifier
 * says how a leaf judges the list; the boundary rules are in kinds.ts QUANTIFIER_HELP.
 * `alternates` are fallback paths, tried in order when the main path finds nothing.
 */
import { defined } from "../../kernel/assert.ts";
import { DOMParser } from "@xmldom/xmldom";
import { QUANTIFIERS } from "./kinds.ts";

/** One field reference inside a condition. */
export type FieldRef = {
  xpath: string;
  jsonPath?: string;
  fieldId?: string;
  alternates?: string[];
  quantifier?: (typeof QUANTIFIERS)[number];
};

/** One field a rule may read: what the picker offers and what a FieldRef must resolve to. */
export type FieldCatalogEntry = {
  fieldId: string;
  xpath: string;
  type: string;
  label?: string;
  /** True when the element may occur more than once (occurs upper bound above 1). */
  repeating?: boolean;
  enumeration?: string[];
};

/** The fields of the rule's message type or linked definition. */
export type FieldCatalog = FieldCatalogEntry[];

/** A message as a rule sees it. Any of the three shapes may be present. */
export type RuleMessage = {
  fields?: Record<string, unknown>;
  xml?: string;
  json?: unknown;
  /** The message's business time (ISO 8601 or epoch ms); aggregate windows are measured in it. */
  eventTime?: string | number;
};

/** Longest path accepted in a FieldRef, in characters. */
const MAX_PATH_LENGTH = 500;
/** Most alternates one FieldRef may carry. */
const MAX_ALTERNATES = 5;
/** Largest XML document a rule will parse, in characters. */
const MAX_XML_LENGTH = 2_000_000;

// A function declaration (not an arrow const) so a call narrows what follows it, as `never` does.
function fail(message: string): never {
  throw Object.assign(new Error(message), { code: "validation_failed" });
}

/**
 * Canonical form of an XPath for matching: no leading slash, no namespace prefixes, no
 * leading `Document` element, no surrounding spaces. `/Document/ns:CstmrCdtTrfInitn/GrpHdr`
 * and `CstmrCdtTrfInitn/GrpHdr` both become `CstmrCdtTrfInitn/GrpHdr`. Predicates such as
 * `Bal[Tp=OPBD]` are kept, with their spaces removed.
 */
export function normalizeXPath(path: unknown): string {
  const segments = String(path ?? "")
    .trim()
    .split("/")
    .map((s) => s.trim().replace(/\s+/g, ""))
    .filter(Boolean)
    .map((s) => (s.startsWith("@") ? `@${localName(s.slice(1))}` : localName(s)));
  if (segments[0] === "Document" && segments.length > 1) segments.shift();
  return segments.join("/");
}

function localName(segment: string): string {
  const bracket = segment.indexOf("[");
  const head = bracket >= 0 ? segment.slice(0, bracket) : segment;
  const tail = bracket >= 0 ? segment.slice(bracket) : "";
  const colon = head.lastIndexOf(":");
  return (colon >= 0 ? head.slice(colon + 1) : head) + tail;
}

/** Validates a raw FieldRef and returns it in canonical form (quantifier defaults to any). */
export function parseFieldRef(raw: unknown, where = "path"): FieldRef {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail(`${where} must be a field reference with an xpath`);
  const r = raw as Record<string, unknown>;
  const xpath = typeof r.xpath === "string" ? r.xpath.trim() : "";
  const fieldId = typeof r.fieldId === "string" ? r.fieldId.trim() : "";
  if (!xpath && !fieldId) fail(`${where}.xpath is required`);
  if (xpath.length > MAX_PATH_LENGTH) fail(`${where}.xpath is longer than ${MAX_PATH_LENGTH} characters`);
  const quantifier = r.quantifier === undefined ? "any" : String(r.quantifier);
  if (!(QUANTIFIERS as readonly string[]).includes(quantifier)) fail(`${where}.quantifier must be ${QUANTIFIERS.join(", ")}`);
  const out: FieldRef = { xpath, quantifier: quantifier as FieldRef["quantifier"] };
  if (fieldId) out.fieldId = fieldId.slice(0, 300);
  if (r.jsonPath !== undefined) {
    if (typeof r.jsonPath !== "string") fail(`${where}.jsonPath must be text`);
    parseJsonPath(r.jsonPath as string, `${where}.jsonPath`);
    out.jsonPath = (r.jsonPath as string).trim();
  }
  if (r.alternates !== undefined) {
    if (!Array.isArray(r.alternates) || r.alternates.some((a) => typeof a !== "string" || !a.trim())) fail(`${where}.alternates must be a list of xpaths`);
    const alternates = (r.alternates as string[]).map((a) => a.trim());
    if (alternates.length > MAX_ALTERNATES) fail(`${where}.alternates holds at most ${MAX_ALTERNATES} paths`);
    if (alternates.some((a) => a.length > MAX_PATH_LENGTH)) fail(`${where}.alternates has a path longer than ${MAX_PATH_LENGTH} characters`);
    if (alternates.length) out.alternates = alternates;
  }
  return out;
}

/** The paths a FieldRef tries, main path first. */
function refPaths(ref: FieldRef): string[] {
  return [ref.xpath, ...(ref.alternates || [])].filter(Boolean);
}

/** The catalogue entry a FieldRef points at, or null when none matches. */
export function resolveFieldRef(ref: FieldRef, catalog: FieldCatalog): FieldCatalogEntry | null {
  for (const path of refPaths(ref)) {
    const wanted = normalizeXPath(path);
    const hit = catalog.find((entry) => normalizeXPath(entry.xpath) === wanted);
    if (hit) return hit;
  }
  if (ref.fieldId) {
    const byId = catalog.find((entry) => entry.fieldId === ref.fieldId);
    if (byId) return byId;
  }
  return null;
}

/** A value counts as missing when nothing was found, or it is null, or it is empty text. */
function isMissing(value: unknown): boolean {
  return value === undefined || value === null || value === "";
}

/**
 * Every value the FieldRef reads from the message, in document order, missing values dropped.
 * The quantifier is not applied here; the leaf applies it (see applyQuantifier()).
 */
export function readValues(ref: FieldRef, message: RuleMessage, catalog: FieldCatalog = []): unknown[] {
  if (message.fields) {
    const found = readFieldKeyed(ref, message.fields, catalog);
    if (found.length) return found;
  }
  if (message.json !== undefined && ref.jsonPath) {
    const found = jsonPathValues(message.json, ref.jsonPath).filter((v) => !isMissing(v));
    if (found.length) return found;
  }
  if (message.xml) {
    for (const path of refPaths(ref)) {
      const found = xmlValues(message.xml, path).filter((v) => !isMissing(v));
      if (found.length) return found;
    }
  }
  return [];
}

function flatList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(flatList);
  return isMissing(value) ? [] : [value];
}

function readFieldKeyed(ref: FieldRef, fields: Record<string, unknown>, catalog: FieldCatalog): unknown[] {
  const keys: string[] = [];
  const entry = resolveFieldRef(ref, catalog);
  if (entry) keys.push(entry.fieldId);
  if (ref.fieldId) keys.push(ref.fieldId);
  for (const path of refPaths(ref)) {
    const normal = normalizeXPath(path);
    keys.push(normal);
    const last = normal.split("/").pop() || "";
    keys.push(last.startsWith("@") ? last.slice(1) : last);
  }
  for (const key of keys) {
    if (key && Object.prototype.hasOwnProperty.call(fields, key)) {
      const found = flatList(fields[key]);
      if (found.length) return found;
    }
  }
  return [];
}

/**
 * How a leaf judges a list of values. `test` is called once per value. The result is true,
 * false, or null when there is nothing to judge (the caller applies the null policy).
 *  - any:   true when one value passes;
 *  - all:   true when every value passes (and there is at least one);
 *  - first: the first value decides.
 */
export function applyQuantifier(values: unknown[], quantifier: FieldRef["quantifier"], test: (value: unknown) => boolean | null): boolean | null {
  if (!values.length) return null;
  if (quantifier === "first") return test(values[0]);
  const results = values.map(test);
  if (quantifier === "all") {
    if (results.some((r) => r === false)) return false;
    return results.every((r) => r === true) ? true : null;
  }
  if (results.some((r) => r === true)) return true;
  return results.every((r) => r === false) ? false : null;
}

// ---- XML, namespace-agnostic ------------------------------------------------------------

type XmlNode = { nodeType: number; localName?: string | null; nodeName?: string; childNodes?: ArrayLike<XmlNode>; textContent?: string | null; attributes?: ArrayLike<{ localName?: string | null; nodeName?: string; value: string }> };

// A rule reads several fields of the same document, so the last few parsed documents are kept.
// Only small documents are cached (the key is the document text itself).
const parsedXml = new Map<string, XmlNode | null>();
const CACHE_DOC_LENGTH = 64_000;
const CACHE_DOCS = 64;

function documentElement(xml: string): XmlNode | null {
  const cached = parsedXml.get(xml);
  if (cached !== undefined) return cached;
  let root: XmlNode | null = null;
  if (xml.length <= MAX_XML_LENGTH) {
    try {
      // xmldom never fetches external entities or DTDs, so a document cannot reach out (XXE).
      const doc = new DOMParser({ onError: () => undefined }).parseFromString(xml, "text/xml") as unknown as { documentElement: XmlNode | null };
      root = doc.documentElement || null;
    } catch {
      root = null;
    }
  }
  if (xml.length <= CACHE_DOC_LENGTH) {
    parsedXml.set(xml, root);
    if (parsedXml.size > CACHE_DOCS) {
      const oldest = parsedXml.keys().next();
      if (!oldest.done) parsedXml.delete(oldest.value);
    }
  }
  return root;
}

const nameOf = (node: { localName?: string | null; nodeName?: string }) => {
  const raw = node.localName || node.nodeName || "";
  const colon = raw.lastIndexOf(":");
  return colon >= 0 ? raw.slice(colon + 1) : raw;
};

function childElements(node: XmlNode): XmlNode[] {
  const out: XmlNode[] = [];
  for (const child of Array.from(node.childNodes || [])) if (child.nodeType === 1) out.push(child);
  return out;
}

function textOf(node: XmlNode): string {
  return String(node.textContent ?? "").trim();
}

/** Splits `Bal[Tp=OPBD]` into its name and predicate, `Tag[2]` into name and index. */
function segmentParts(segment: string): { name: string; predicate?: { tag: string; value: string }; index?: number } {
  const m = /^([^[\]]+)(?:\[([^\]]+)\])?$/.exec(segment);
  if (!m) return { name: segment };
  const name = defined(m[1], "the path segment name");
  const inner = m[2];
  if (!inner) return { name };
  if (/^\d+$/.test(inner)) return { name, index: Number(inner) };
  const eq = /^([^=]+)=['"]?([^'"]*)['"]?$/.exec(inner);
  return eq ? { name, predicate: { tag: localName(defined(eq[1], "the predicate tag").trim()), value: defined(eq[2], "the predicate value").trim() } } : { name };
}

/** Text of every node the path selects in the document, matched by local name only. */
export function xmlValues(xml: string, path: string): string[] {
  const root = documentElement(xml);
  if (!root) return [];
  const segments = normalizeXPath(path).split("/").filter(Boolean);
  if (!segments.length) return [];
  // The path is relative to Document (normalizeXPath() drops a leading Document). Start at the
  // root when its name is the first segment, otherwise one level below a Document root.
  let current: XmlNode[];
  const first = segmentParts(defined(segments[0], "the first path segment"));
  if (nameOf(root) === first.name) current = [root];
  else if (nameOf(root) === "Document") current = childElements(root).filter((c) => nameOf(c) === first.name);
  else current = [];
  current = filterSegment(current, first);
  for (const raw of segments.slice(1)) {
    if (raw.startsWith("@")) {
      const attr = raw.slice(1);
      return current.flatMap((node) => {
        const found: string[] = [];
        for (const a of Array.from(node.attributes || [])) if (nameOf(a) === attr) found.push(String(a.value).trim());
        return found;
      });
    }
    const part = segmentParts(raw);
    current = filterSegment(current.flatMap((node) => childElements(node).filter((c) => nameOf(c) === part.name)), part);
    if (!current.length) return [];
  }
  return current.map(textOf);
}

function filterSegment(nodes: XmlNode[], part: ReturnType<typeof segmentParts>): XmlNode[] {
  let out = nodes;
  if (part.predicate) {
    const { tag, value } = part.predicate;
    out = out.filter((node) => childElements(node).some((c) => nameOf(c) === tag && textOf(c) === value));
  }
  if (part.index !== undefined) {
    const picked = out[part.index - 1];
    out = picked ? [picked] : [];
  }
  return out;
}

// ---- JSONPath (RFC 9535 subset) ---------------------------------------------------------

type JsonStep = { kind: "member"; name: string } | { kind: "index"; index: number } | { kind: "wildcard" };

/**
 * Parses the RFC 9535 subset Rule Bench supports: the root `$`, `.name`, `['name']`,
 * `[n]` (zero-based, negative from the end) and the wildcards `.*` and `[*]`. Filters,
 * slices, unions and descendant segments (`..`) are refused, so a path is never ambiguous.
 */
export function parseJsonPath(path: string, where = "jsonPath"): JsonStep[] {
  const text = String(path).trim();
  if (!text.startsWith("$")) fail(`${where} must start with $`);
  if (text.length > MAX_PATH_LENGTH) fail(`${where} is longer than ${MAX_PATH_LENGTH} characters`);
  const steps: JsonStep[] = [];
  let i = 1;
  while (i < text.length) {
    const c = text[i];
    if (c === "." && text[i + 1] === ".") fail(`${where}: descendant segments (..) are not supported`);
    if (c === ".") {
      const m = /^\.(\*|[A-Za-z_][A-Za-z0-9_-]*)/.exec(text.slice(i));
      if (!m) fail(`${where}: expected a member name after "."`);
      const token = defined(m[1], "the member token");
      steps.push(token === "*" ? { kind: "wildcard" } : { kind: "member", name: token });
      i += m[0].length;
      continue;
    }
    if (c === "[") {
      const m = /^\[(?:(\*)|(-?\d+)|'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\]/.exec(text.slice(i));
      if (!m) fail(`${where}: supported selectors are .name, ['name'], [n] and [*]`);
      if (m[1]) steps.push({ kind: "wildcard" });
      else if (m[2] !== undefined) steps.push({ kind: "index", index: Number(m[2]) });
      else steps.push({ kind: "member", name: (m[3] ?? m[4] ?? "").replace(/\\(.)/g, "$1") });
      i += m[0].length;
      continue;
    }
    fail(`${where}: unexpected "${c}" at position ${i}`);
  }
  return steps;
}

/** Every node the JSONPath selects, in document order, before jsonPathValues()'s own final
    flatten step. A selected array stays one node here -- the right shape for a caller that wants
    the exact value living at a path (which might itself be an array), as opposed to "every value
    across repeating elements", which is what jsonPathValues() itself answers. */
export function jsonPathSelect(document: unknown, path: string): unknown[] {
  let steps: JsonStep[];
  try {
    steps = parseJsonPath(path);
  } catch {
    return [];
  }
  let nodes: unknown[] = [document];
  for (const step of steps) {
    const next: unknown[] = [];
    for (const node of nodes) {
      if (step.kind === "member") {
        if (node && typeof node === "object" && !Array.isArray(node) && Object.prototype.hasOwnProperty.call(node, step.name)) next.push((node as Record<string, unknown>)[step.name]);
      } else if (step.kind === "index") {
        if (Array.isArray(node)) {
          const at = step.index < 0 ? node.length + step.index : step.index;
          if (at >= 0 && at < node.length) next.push(node[at]);
        }
      } else if (Array.isArray(node)) next.push(...node);
      else if (node && typeof node === "object") next.push(...Object.values(node as Record<string, unknown>));
    }
    nodes = next;
  }
  return nodes;
}

/** Every value the JSONPath selects, in document order, with a selected array flattened into its
    own elements (repeating-element semantics: "all the values across every match"). A bad path
    selects nothing. */
export function jsonPathValues(document: unknown, path: string): unknown[] {
  return jsonPathSelect(document, path).flatMap((n) => (Array.isArray(n) ? n : [n]));
}
