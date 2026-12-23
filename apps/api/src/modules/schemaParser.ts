// Same pattern as isoCatalog.ts's inferIsoCode (kept local, not imported, to avoid a
// circular import: isoCatalog.ts already imports parseSchema from this file).
const ISO_CODE_RE = /\b([a-z]{4}\.\d{3}\.\d{3}\.\d{2})\b/i;

import { defined } from "../kernel/assert.ts";
import { readXsd, type XsdField } from "./xsdModel.ts";
import { xmlHostileProblem, xmlWellFormedProblem } from "./xmlWellFormed.ts";

export type DetectedFormat = "xsd" | "json_schema" | "openapi" | "xml_instance" | "custom";

export type ParsedField = {
  fieldKey: string;
  label: string;
  /** Position in the source, used to keep fields in document order. */
  sortHint?: number;
  groupName?: string;
  xpath?: string;
  mandatory: boolean;
  occurs: string;
  dataType: string;
  description?: string;
  /** Facets the value must satisfy (XSD restrictions), when the source declares them. */
  constraints?: Record<string, unknown>;
  /** Flat copies of the common facets, read by message autofill (isoCatalog, Message Designer). */
  schemaType?: string;
  maxLength?: number;
  minLength?: number;
  minimum?: number;
  maximum?: number;
  enumeration?: string[];
  pattern?: string;
};

type ParseFinding = {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  location?: string;
};

/** A group of fields and how often the scheme lets it appear (CdtTrfTxInf 1..n). Only
 *  the structural XSD reader knows this; the other formats leave it out. */
type ParsedGroup = { name: string; xpath: string; mandatory: boolean; occurs: string };

export type ParseResult = {
  format: DetectedFormat;
  confidence: number;
  msgType?: string;
  namespace?: string;
  version?: string;
  name?: string;
  fieldCount: number;
  fields: ParsedField[];
  groups?: ParsedGroup[];
  findings: ParseFinding[];
};

const TYPE_MAP: Record<string, string> = {
  string: "text",
  text: "text",
  number: "number",
  integer: "number",
  decimal: "amount",
  amount: "amount",
  currency: "currency",
  country: "country",
  iban: "iban",
  bic: "bic",
  datetime: "datetime",
  date: "date",
  boolean: "text",
};

function mapType(raw: string | undefined): string {
  if (!raw) return "text";
  const key = raw.toLowerCase().replace(/^xs:/, "").replace(/^xsd:/, "");
  return TYPE_MAP[key] || (/datetime$/i.test(key) ? "datetime" : /date$/i.test(key) ? "date" : "text");
}

function titleFromKey(key: string): string {
  return key
    .replace(/([A-Z])/g, " $1")
    .replace(/[_.-]+/g, " ")
    .replace(/^\s+/, "")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function detectFormat(fileName: string, content: string): { format: DetectedFormat; confidence: number } {
  const trimmed = content.trim();
  const lowerName = fileName.toLowerCase();
  if (/"openapi"\s*:/.test(trimmed) || /swagger/i.test(trimmed) && /"paths"\s*:/.test(trimmed)) {
    return { format: "openapi", confidence: 0.92 };
  }
  if (/"\$schema"\s*:/.test(trimmed) || /"properties"\s*:/.test(trimmed)) {
    return { format: "json_schema", confidence: 0.9 };
  }
  if (/<(xs|xsd):schema\b/i.test(trimmed) || lowerName.endsWith(".xsd")) {
    return { format: "xsd", confidence: 0.88 };
  }
  if (/<(xs|xsd):element\b/i.test(trimmed)) {
    return { format: "xsd", confidence: 0.7 };
  }
  if (trimmed.startsWith("<") && /<\/[A-Za-z_][\w:.-]*>/.test(trimmed)) {
    return { format: "xml_instance", confidence: lowerName.endsWith(".xml") ? 0.85 : 0.55 };
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed?.fields) || Array.isArray(parsed)) {
      return { format: "custom", confidence: 0.85 };
    }
  } catch {
    // fall through
  }
  if (lowerName.endsWith(".json")) return { format: "custom", confidence: 0.4 };
  return { format: "custom", confidence: 0.3 };
}

// No depth limit: a $ref already open on the current branch (a recursive definition)
// becomes a leaf. JSON_MAX_FIELDS only guards against a pathological file.
const JSON_MAX_FIELDS = 100_000;

/** Resolves "#/definitions/X" / "#/$defs/X" refs one level (the common case in
 *  hand-authored/ISO-style JSON Schemas); leaves anything else (external/HTTP refs)
 *  unresolved rather than guessing. */
function resolveRef(spec: Record<string, unknown>, doc: Record<string, unknown>): Record<string, unknown> {
  const ref = typeof spec.$ref === "string" ? spec.$ref : undefined;
  if (!ref || !ref.startsWith("#/")) return spec;
  const parts = ref.slice(2).split("/");
  let node: unknown = doc;
  for (const part of parts) {
    if (!node || typeof node !== "object") return spec;
    node = (node as Record<string, unknown>)[part];
  }
  return node && typeof node === "object" ? (node as Record<string, unknown>) : spec;
}

/** Only the immediate object being walked previously ever got a field: a property whose
 *  own schema was itself `{"type":"object","properties":{...}}` (very common — that's how
 *  a JSON Schema expresses an ISO 20022-style message with a "Document" wrapper, or any
 *  nested group of fields) collapsed to one field named after the wrapper, with everything
 *  inside it silently dropped. Recurses into nested `properties` (and into `items` for
 *  arrays of objects) the same way the XSD side now recurses into referenced complexTypes,
 *  so a schema like {"properties":{"Document":{"type":"object","properties":{"GrpHdr":...
 *  }}}} reports "Document/GrpHdr/..." fields instead of just "Document". */
function walkJsonProperties(
  properties: Record<string, unknown>,
  required: Set<string>,
  parentPath: string,
  parentMandatory: boolean,
  doc: Record<string, unknown>,
  depth: number,
  out: ParsedField[],
  openRefs: Set<string> = new Set()
): void {
  let index = out.length;
  for (const [key, rawSpec] of Object.entries(properties)) {
    if (out.length >= JSON_MAX_FIELDS) return;
    if (!rawSpec || typeof rawSpec !== "object") continue;
    const spec = resolveRef(rawSpec as Record<string, unknown>, doc);
    const path = `${parentPath}/${key}`;
    const ownMandatory = required.has(key);
    const mandatory = parentMandatory && ownMandatory;
    const type = typeof spec.type === "string" ? spec.type : undefined;
    const nestedProps = spec.properties && typeof spec.properties === "object" ? (spec.properties as Record<string, unknown>) : undefined;
    const arrayItems = type === "array" && spec.items && typeof spec.items === "object" ? resolveRef(spec.items as Record<string, unknown>, doc) : undefined;
    const arrayItemProps = arrayItems?.properties && typeof arrayItems.properties === "object" ? (arrayItems.properties as Record<string, unknown>) : undefined;
    const childProps = nestedProps || arrayItemProps;
    const occurs = type === "array" ? `${ownMandatory ? spec.minItems ?? 1 : 0}..${spec.maxItems ?? "n"}` : ownMandatory ? "1" : "0..1";
    const refs = [(rawSpec as Record<string, unknown>).$ref, (spec.items as Record<string, unknown> | undefined)?.$ref].filter((r): r is string => typeof r === "string");
    if (childProps && !refs.some((r) => openRefs.has(r))) {
      const requiredSource: unknown = nestedProps ? spec.required : arrayItems?.required;
      const childRequired = new Set(Array.isArray(requiredSource) ? (requiredSource as string[]) : []);
      walkJsonProperties(childProps, childRequired, path, mandatory, doc, depth + 1, out, new Set([...openRefs, ...refs]));
      continue;
    }
    const valueSchema = arrayItems || spec;
    const constraints: Record<string, unknown> = {};
    for (const key of ["minLength", "maxLength", "pattern", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "format", "const"] as const) {
      if (valueSchema[key] !== undefined) constraints[key] = valueSchema[key];
    }
    if (Array.isArray(valueSchema.enum)) constraints.enum = valueSchema.enum;
    if (type === "array") {
      if (typeof spec.minItems === "number") constraints.minItems = spec.minItems;
      if (typeof spec.maxItems === "number") constraints.maxItems = spec.maxItems;
    }
    out.push({
      fieldKey: key,
      label: String(spec.title || titleFromKey(key)),
      xpath: path,
      mandatory,
      occurs,
      dataType: mapType(String(valueSchema.format || valueSchema.type || "string")),
      description: spec.description ? String(spec.description) : undefined,
      constraints,
      schemaType: String(valueSchema.format || valueSchema.type || "string"),
      ...(typeof valueSchema.maxLength === "number" ? { maxLength: valueSchema.maxLength } : {}),
      ...(typeof valueSchema.minLength === "number" ? { minLength: valueSchema.minLength } : {}),
      ...(typeof valueSchema.minimum === "number" ? { minimum: valueSchema.minimum } : {}),
      ...(typeof valueSchema.maximum === "number" ? { maximum: valueSchema.maximum } : {}),
      ...(typeof valueSchema.pattern === "string" ? { pattern: valueSchema.pattern } : {}),
      ...(Array.isArray(valueSchema.enum) ? { enumeration: valueSchema.enum.map(String) } : {}),
      sortHint: index++,
    });
  }
}

function parseJsonSchema(content: string): ParseResult {
  const findings: ParseFinding[] = [];
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(content);
  } catch {
    return {
      format: "json_schema",
      confidence: 0.2,
      fieldCount: 0,
      fields: [],
      findings: [{ severity: "error", code: "invalid_json", message: "Content is not valid JSON" }],
    };
  }
  const properties = (doc.properties || {}) as Record<string, unknown>;
  const required = new Set(Array.isArray(doc.required) ? (doc.required as string[]) : []);
  const fields: ParsedField[] = [];
  walkJsonProperties(properties, required, "", true, doc, 0, fields);
  if (!fields.length) {
    findings.push({ severity: "warning", code: "no_properties", message: "JSON Schema has no properties" });
  }
  return {
    format: "json_schema",
    confidence: 0.9,
    msgType: String(doc.title || "custom.json"),
    namespace: typeof doc.$id === "string" ? doc.$id : undefined,
    version: typeof doc.version === "string" ? doc.version : "1",
    name: String(doc.title || "Imported JSON Schema"),
    fieldCount: fields.length,
    fields,
    findings,
  };
}

function parseCustom(content: string): ParseResult {
  const findings: ParseFinding[] = [];
  let doc: unknown;
  try {
    doc = JSON.parse(content);
  } catch {
    return {
      format: "custom",
      confidence: 0.1,
      fieldCount: 0,
      fields: [],
      findings: [{ severity: "error", code: "invalid_custom", message: "Custom schema must be JSON with a fields array" }],
    };
  }
  const source = Array.isArray(doc) ? doc : (doc as { fields?: unknown[] }).fields;
  if (!Array.isArray(source)) {
    findings.push({ severity: "error", code: "missing_fields", message: "Expected a fields array" });
    return { format: "custom", confidence: 0.2, fieldCount: 0, fields: [], findings };
  }
  const fields: ParsedField[] = [];
  source.forEach((raw, index) => {
    const row = raw as Record<string, unknown>;
    const key = String(row.id || row.fieldKey || row.name || `field_${index + 1}`);
    fields.push({
      fieldKey: key,
      label: String(row.label || titleFromKey(key)),
      groupName: row.group ? String(row.group) : undefined,
      xpath: row.xpath ? String(row.xpath) : `/${key}`,
      mandatory: row.required === true || row.mandatory === true,
      occurs: String(row.occurs || (row.required ? "1" : "0..1")),
      dataType: mapType(String(row.type || row.dataType || "text")),
      description: row.description ? String(row.description) : undefined,
    });
  });
  const header = Array.isArray(doc) ? {} : (doc as Record<string, unknown>);
  return {
    format: "custom",
    confidence: 0.85,
    msgType: header.code ? String(header.code) : "custom.message",
    version: header.version ? String(header.version) : "1",
    name: header.name ? String(header.name) : "Custom message",
    fieldCount: fields.length,
    fields,
    findings,
  };
}

function localName(tag: string): string {
  const idx = tag.indexOf(":");
  return idx >= 0 ? tag.slice(idx + 1) : tag;
}

function inferInstanceType(value: string): string {
  const v = value.trim();
  if (!v) return "text";
  if (/^-?\d+\.\d+$/.test(v)) return "amount";
  if (/^-?\d+$/.test(v)) return "number";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v)) return "datetime";
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return "date";
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v)) return "iban";
  if (/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(v)) return "bic";
  if (/^[A-Z]{3}$/.test(v)) return "currency";
  if (/^[A-Z]{2}$/.test(v)) return "country";
  return "text";
}

// A real ISO 20022 message instance (an actual <Document> payload, not an
// XSD schema) has no xs:element declarations to read occurs/type from, so
// this walks the tag tree itself: every leaf element (no child elements)
// becomes a field keyed by its full ancestor path, and an element repeated
// under the same parent is folded into one field with an inflated occurs.
function parseXmlInstance(content: string): ParseResult {
  const findings: ParseFinding[] = [];
  const cleaned = content.replace(/<\?xml[\s\S]*?\?>/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const tokenRe = /<(\/)?([A-Za-z_][\w:.-]*)(?:\s+[^<>]*?)?(\/)?>|([^<]+)/g;
  const stack: Array<{ name: string; path: string; hasChildElement: boolean; text: string }> = [];
  const seen = new Map<string, { field: ParsedField; count: number }>();
  const order: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(cleaned))) {
    const [, closing, tagName, selfClosing, text] = match;
    if (text !== undefined) {
      const open = stack.at(-1);
      if (open) open.text += text;
      continue;
    }
    const name = localName(tagName ?? "");
    if (closing) {
      const entry = stack.pop();
      if (!entry || entry.name !== name) continue;
      const parent = stack.at(-1);
      if (parent) parent.hasChildElement = true;
      if (!entry.hasChildElement) {
        const existing = seen.get(entry.path);
        if (existing) existing.count += 1;
        else {
          seen.set(entry.path, {
            count: 1,
            field: { fieldKey: name, label: titleFromKey(name), xpath: entry.path, mandatory: true, occurs: "1..1", dataType: inferInstanceType(entry.text) },
          });
          order.push(entry.path);
        }
      }
      continue;
    }
    const parentPath = stack.at(-1)?.path ?? "";
    const path = `${parentPath}/${name}`;
    if (selfClosing) {
      const parent = stack.at(-1);
      if (parent) parent.hasChildElement = true;
      const existing = seen.get(path);
      if (existing) existing.count += 1;
      else {
        seen.set(path, { count: 1, field: { fieldKey: name, label: titleFromKey(name), xpath: path, mandatory: true, occurs: "1..1", dataType: "text" } });
        order.push(path);
      }
      continue;
    }
    stack.push({ name, path, hasChildElement: false, text: "" });
  }
  const fields: ParsedField[] = order.map((path) => {
    const row = defined(seen.get(path), "a parsed XML field row");
    const field = row.field;
    if (row.count > 1) field.occurs = `1..${row.count}`;
    return field;
  });
  if (!fields.length) {
    findings.push({ severity: "error", code: "no_elements", message: "No XML elements could be extracted from this instance document." });
  }
  const rootMatch = /<([A-Za-z_][\w:.-]*)(?:\s[^<>]*)?>/.exec(cleaned);
  const rootName = rootMatch?.[1] ? localName(rootMatch[1]) : "Document";
  const nsMatch = /xmlns(?::\w+)?="([^"]+)"/i.exec(cleaned);
  return {
    format: "xml_instance",
    confidence: fields.length ? 0.75 : 0.35,
    msgType: undefined,
    namespace: nsMatch?.[1],
    version: "1",
    name: `Imported ${rootName}`,
    fieldCount: fields.length,
    fields,
    findings,
  };
}

type XsdElementDecl = { name: string; type?: string; minOccurs: string; maxOccurs: string };
type XsdComplexType = { name: string; elements: XsdElementDecl[]; extensionBase?: string };

function xsdAttr(raw: string | undefined, name: string): string | undefined {
  if (!raw) return undefined;
  const m = raw.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, "i"));
  return m ? m[1] : undefined;
}

function stripPrefix(qname: string | undefined): string | undefined {
  if (!qname) return undefined;
  const idx = qname.indexOf(":");
  return idx >= 0 ? qname.slice(idx + 1) : qname;
}

// Every field previously came from one flat regex scan of every <xs:element> in the whole
// file, with no regard for which complexType it actually belonged to. Real ISO 20022 XSDs
// bundle a message's own fields alongside dozens of shared building-block complexTypes
// (GroupHeader, PartyIdentification, PostalAddress, agents, ...) reused by nearly every
// message in the family — so two structurally different messages that happen to share a
// similar mix of common types (a very ordinary thing for two "wrapper-style" pacs messages
// to do) came out with suspiciously identical, or near-identical, field and mandatory
// counts, because the parser was really counting "how many elements are declared anywhere
// in this file", not "how many fields does this specific message type have". Parses every
// named <xs:complexType> once into a lookup, then walks outward from the message's own
// root element only, resolving each field's `type` into its complexType (recursing into
// nested types, and into <xs:extension base="..."> parents) instead of scanning the whole
// document — so the result matches the one message this file declares, not the file's
// entire contents.
export function parseComplexTypes(content: string): Map<string, XsdComplexType> {
  const types = new Map<string, XsdComplexType>();
  // Non-greedy up to the first closing </complexType>: correct for the standard ISO 20022
  // authoring style (named, schema-root-level complexTypes, never nested inside each
  // other) which is what every official ISO 20022 XSD uses. A hand-authored XSD that nests
  // an anonymous complexType inside another would confuse this — parseXsdScoped() below
  // falls back to the old flat scan whenever that leaves fields looking implausible.
  // Linear scan (KAN-2677): the opening tags and the closing tags are each found once, then paired by position. The old
  // single regex with a lazy body re-scanned to the end of the file for every opening tag that had no closing tag, which
  // is quadratic on a file full of self-closed or unterminated complexType elements. An opening with no closing after it
  // ends the scan, as the regex's last failed attempt did.
  const openRe = /<(?:xs|xsd):complexType\b([^>]*)>/gi;
  const closings = [...content.matchAll(/<\/(?:xs|xsd):complexType>/gi)].map((m) => m.index ?? 0);
  let closeIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = openRe.exec(content))) {
    const bodyStart = openRe.lastIndex;
    while (closeIdx < closings.length && (closings[closeIdx] ?? 0) < bodyStart) closeIdx++;
    if (closeIdx >= closings.length) break;
    const bodyEnd = closings[closeIdx] ?? bodyStart;
    const closeLength = (/<\/(?:xs|xsd):complexType>/i.exec(content.slice(bodyEnd, bodyEnd + 20)) ?? [""])[0].length;
    openRe.lastIndex = bodyEnd + closeLength;
    const name = xsdAttr(match[1], "name");
    if (!name) continue;
    const body = content.slice(bodyStart, bodyEnd);
    const inheritMatch = /<(?:xs|xsd):(?:extension|restriction)\b([^>]*)>/i.exec(body);
    const extensionBase = inheritMatch ? stripPrefix(xsdAttr(inheritMatch[1], "base")) : undefined;
    const elements: XsdElementDecl[] = [];
    const elementRe = /<(?:xs|xsd):element\b([^>]*?)\/?>/gi;
    let elMatch: RegExpExecArray | null;
    while ((elMatch = elementRe.exec(body))) {
      const attrs = elMatch[1];
      const elName = xsdAttr(attrs, "name") || stripPrefix(xsdAttr(attrs, "ref"));
      if (!elName) continue;
      elements.push({
        name: elName,
        type: stripPrefix(xsdAttr(attrs, "type")),
        minOccurs: xsdAttr(attrs, "minOccurs") ?? "1",
        maxOccurs: xsdAttr(attrs, "maxOccurs") ?? "1",
      });
    }
    types.set(name, { name, elements, extensionBase });
  }
  return types;
}

/** All of a type's own elements plus, recursively, everything it inherits via extension/restriction. */
function resolvedElementsOf(typeName: string, types: Map<string, XsdComplexType>, seen: Set<string>): XsdElementDecl[] {
  if (seen.has(typeName)) return []; // cyclic inheritance guard
  const type = types.get(typeName);
  if (!type) return [];
  seen.add(typeName);
  const inherited = type.extensionBase ? resolvedElementsOf(type.extensionBase, types, seen) : [];
  return [...inherited, ...type.elements];
}

/** Elements declared directly under <xs:schema> — i.e. with every <xs:complexType>...
 *  </xs:complexType> body blanked out first, so an element nested inside some unrelated
 *  complexType (GrpHdr, TxInf, MsgId, ...) is never mistaken for a schema-level root. */
function topLevelElements(content: string): XsdElementDecl[] {
  const stripped = content.replace(/<(?:xs|xsd):complexType\b[^>]*>[\s\S]*?<\/(?:xs|xsd):complexType>/gi, "");
  const topLevelElRe = /<(?:xs|xsd):element\b([^>]*?)\/?>/gi;
  const topLevel: XsdElementDecl[] = [];
  let match: RegExpExecArray | null;
  while ((match = topLevelElRe.exec(stripped))) {
    const attrs = match[1];
    const name = xsdAttr(attrs, "name");
    if (!name) continue;
    topLevel.push({ name, type: stripPrefix(xsdAttr(attrs, "type")), minOccurs: xsdAttr(attrs, "minOccurs") ?? "1", maxOccurs: xsdAttr(attrs, "maxOccurs") ?? "1" });
  }
  return topLevel;
}

/** The ISO 20022 convention: <xs:element name="Document" type="Document"/>, whose
 *  "Document" complexType has exactly one child element — the actual message
 *  (e.g. FIToFIPmtStsReq of type FIToFIPaymentStatusRequestV03). That child is this
 *  file's one true root; everything under it is this message's own field tree.
 *
 *  Returns a LIST because not every uploaded XSD follows that convention: a hand-authored
 *  "custom field list" schema (Import Scheme also accepts these, not just official ISO
 *  files) often declares several unrelated fields directly at schema level with no
 *  wrapping message element at all. Treating the first one as "the root" and discarding
 *  the rest would silently drop fields — each schema-level element is its own root instead,
 *  and their fields are unioned, which reproduces the old flat behavior exactly for that
 *  shape of file while still fully scoping the common ISO 20022 case above.
 */
function findMessageRoots(content: string, types: Map<string, XsdComplexType>): XsdElementDecl[] {
  const topLevel = topLevelElements(content);
  const docEl = topLevel.find((el) => el.name === "Document");
  if (docEl?.type) {
    const docType = types.get(docEl.type);
    const child = docType?.elements[0];
    if (child) return [child];
  }
  return topLevel;
}

// Recursion stops at a repeated type (ancestry); MAX_FIELDS only guards against a
// pathological file. There is no depth limit.
const MAX_FIELDS = 100_000;

function walkElement(
  el: XsdElementDecl,
  parentPath: string,
  parentMandatory: boolean,
  types: Map<string, XsdComplexType>,
  ancestry: Set<string>,
  depth: number,
  out: ParsedField[]
): void {
  if (out.length >= MAX_FIELDS) return;
  const path = `${parentPath}/${el.name}`;
  const ownMandatory = el.minOccurs !== "0";
  const mandatory = parentMandatory && ownMandatory;
  const occurs = el.maxOccurs === "unbounded" ? `${el.minOccurs}..n` : `${el.minOccurs}..${el.maxOccurs}`;
  const childType = el.type && !ancestry.has(el.type) ? types.get(el.type) : undefined;
  if (!el.type || !childType) {
    // Leaf field: either a built-in/simple type (Max35Text, ISODateTime, ...) or an
    // unresolvable/self-referencing type — either way, this is where the tree ends.
    out.push({ fieldKey: el.name, label: titleFromKey(el.name), xpath: path, mandatory, occurs, dataType: mapType(el.type), schemaType: el.type });
    return;
  }
  const nextAncestry = new Set(ancestry);
  nextAncestry.add(el.type);
  const elements = resolvedElementsOf(el.type, types, new Set());
  if (!elements.length) {
    // Named complexType with no element children (attribute-only or empty) — still a
    // meaningful leaf for field-count purposes.
    out.push({ fieldKey: el.name, label: titleFromKey(el.name), xpath: path, mandatory, occurs, dataType: mapType(el.type) });
    return;
  }
  for (const child of elements) {
    walkElement(child, path, mandatory, types, nextAncestry, depth + 1, out);
  }
}

/** Rewrites every anonymous <xs:complexType> nested inside an <xs:element> into a named,
 *  schema-level type the element points at via type="...". Hand-authored XSDs (the Sand
 *  Bench event schema, most "custom" message files) nest their structure this way instead
 *  of the ISO 20022 named-type style; without this the scoped walk found nothing and fell
 *  back to the flat scan, so every field came out as "//name" and the Tree / Diagram views
 *  had no hierarchy to draw. Innermost types are hoisted first, so any depth works. */
function hoistAnonymousComplexTypes(content: string): string {
  const innermost = /<(xs|xsd):element\b([^>]*?)(?<!\/)>(\s*(?:<\1:annotation\b[\s\S]*?<\/\1:annotation>\s*)?)<\1:complexType\b(?![^>]*\bname\s*=)([^>]*)>((?:(?!<\1:complexType\b|<\/\1:complexType>)[\s\S])*)<\/\1:complexType>\s*<\/\1:element>/;
  const hoisted: string[] = [];
  let out = content;
  for (let guard = 0; guard < 2000; guard++) {
    const m = innermost.exec(out);
    if (!m) break;
    const [whole, prefix, elAttrs = "", , ctAttrs = "", body = ""] = m;
    const typeName = `__anon${hoisted.length + 1}_${xsdAttr(elAttrs, "name") || "el"}`;
    hoisted.push(`<${prefix}:complexType name="${typeName}"${ctAttrs}>${body}</${prefix}:complexType>`);
    out = out.slice(0, m.index) + `<${prefix}:element${elAttrs.replace(/\s*\btype\s*=\s*(["'])[^"']*\1/i, "")} type="${typeName}"/>` + out.slice(m.index + whole.length);
  }
  return hoisted.length ? out + "\n" + hoisted.join("\n") : out;
}

/** Returns null (never an empty-but-non-null result) when it can't find a confident
 *  message root, so the caller knows to fall back to the old flat whole-file scan rather
 *  than report "0 fields" for a schema this approach doesn't understand. */
function parseXsdScoped(raw: string): { fields: ParsedField[]; rootName: string } | null {
  const content = hoistAnonymousComplexTypes(raw);
  const types = parseComplexTypes(content);
  const roots = findMessageRoots(content, types);
  if (!roots.length) return null;
  const fields: ParsedField[] = [];
  for (const root of roots) {
    walkElement(root, "", true, types, new Set(), 0, fields);
  }
  if (!fields.length) return null;
  // A single resolved root (the ISO 20022 Document-wrapper case, or a lone custom root
  // element) names the message; several sibling schema-level roots means this file is a
  // flat field list rather than one named message, so there's no single message name to
  // report — the file name/namespace fallbacks further down cover that case instead.
  const [only] = roots;
  return { fields, rootName: only && roots.length === 1 ? only.name : "" };
}

const INTEGER_BASES = /^(integer|int|long|short|byte|nonNegativeInteger|positiveInteger|nonPositiveInteger|negativeInteger|unsigned(Long|Int|Short|Byte))$/;

/** The generator's value kind for an XSD leaf: from its built-in base, sharpened by what
 *  the named type or element says it holds (ActiveCurrencyCode, Ctry, IBAN2007Identifier). */
function xsdDataType(field: XsdField): string {
  const base = field.base;
  if (base === "dateTime") return "datetime";
  if (base === "date") return "date";
  if (base === "decimal" || base === "float" || base === "double") return "amount";
  if (INTEGER_BASES.test(base)) return "number";
  if (base === "boolean") return mapType("boolean");
  const hint = `${field.typeName || ""} ${field.name}`;
  if (/Currency|\bCcy\b/i.test(hint)) return "currency";
  if (/Country|\bCtry\b/i.test(hint)) return "country";
  if (/IBAN/i.test(hint)) return "iban";
  if (/\bBIC|BICFI|AnyBIC/i.test(hint)) return "bic";
  return "text";
}

function xsdParsedField(field: XsdField): ParsedField {
  const { base: _base, ...facets } = field.constraints;
  const parent = field.xpath.split("/").slice(-2, -1)[0] || "";
  return {
    fieldKey: field.name,
    label: field.attribute ? `${titleFromKey(parent)} ${field.name}`.trim() : titleFromKey(field.name),
    xpath: field.xpath,
    mandatory: field.mandatory,
    occurs: field.occurs,
    dataType: xsdDataType(field),
    ...(Object.keys(facets).length ? { constraints: { base: field.base, ...facets } } : {}),
    ...(field.typeName ? { schemaType: field.typeName } : {}),
    ...((facets.maxLength ?? facets.length) !== undefined ? { maxLength: facets.maxLength ?? facets.length } : {}),
    ...((facets.minLength ?? facets.length) !== undefined ? { minLength: facets.minLength ?? facets.length } : {}),
    // XSD's numeric bound facets are minInclusive/maxInclusive (strings); exclusive bounds
    // aren't carried as a top-level minimum/maximum since they mean a strictly-greater-than
    // bound, not the inclusive one minimum/maximum represent elsewhere in this type.
    ...(facets.minInclusive !== undefined ? { minimum: Number(facets.minInclusive) } : {}),
    ...(facets.maxInclusive !== undefined ? { maximum: Number(facets.maxInclusive) } : {}),
    ...(facets.enum?.length ? { enumeration: facets.enum } : {}),
    ...(facets.pattern ? { pattern: facets.pattern } : {}),
  };
}

function parseXsd(content: string): ParseResult {
  const findings: ParseFinding[] = [];
  // KAN-2592: the readers below are regex/tag scanners and happily extract fields from a file
  // that was cut off or damaged. A file that is not XML is refused here, with its reason, so
  // every caller (Validate, Confirm upload, from-URL, in-place edit, converter) agrees.
  // KAN-2634: a hostile file (DOCTYPE/ENTITY, absurd nesting, oversize) is refused before any
  // XML reader sees it, so no entity is ever expanded or fetched and no reader can run out of stack.
  const hostile = xmlHostileProblem(content);
  if (hostile) {
    return {
      format: "xsd",
      confidence: 0.4,
      msgType: "imported.xsd",
      version: "1",
      name: "Imported XSD",
      fieldCount: 0,
      fields: [],
      findings: [{ severity: "error", code: "hostile_xml", message: `The schema file was refused because ${hostile}.` }],
    };
  }
  const notXml = xmlWellFormedProblem(content);
  if (notXml) {
    return {
      format: "xsd",
      confidence: 0.4,
      msgType: "imported.xsd",
      version: "1",
      name: "Imported XSD",
      fieldCount: 0,
      fields: [],
      findings: [{ severity: "error", code: "not_well_formed", message: `The schema is not well-formed XML (${notXml}). The file may be truncated or damaged; check it and upload it again.` }],
    };
  }
  // The structural reader handles inline types, simpleContent attributes and facets; the
  // older scoped reader stays as a fallback for anything it cannot read.
  const model = readXsd(content);
  const scoped = model ? { fields: model.fields.map(xsdParsedField), rootName: model.rootName } : parseXsdScoped(content);
  let fields: ParsedField[];
  let rootName: string | undefined;
  if (scoped) {
    fields = scoped.fields;
    rootName = scoped.rootName;
  } else {
    // Fallback: the file doesn't match the standard ISO 20022 Document-wrapper layout
    // (or parseXsdScoped couldn't resolve a root) — better an unscoped-but-non-empty
    // field list than none at all.
    fields = [];
    const elementRe = /<(?:xs|xsd):element\b([^>]*)\/?>/gi;
    let match: RegExpExecArray | null;
    while ((match = elementRe.exec(content))) {
      const attrs = match[1];
      const name = xsdAttr(attrs, "name");
      if (!name || ["Document", "schema"].includes(name)) continue;
      const type = stripPrefix(xsdAttr(attrs, "type"));
      const minOccurs = xsdAttr(attrs, "minOccurs") ?? "1";
      const maxOccurs = xsdAttr(attrs, "maxOccurs") ?? "1";
      fields.push({
        fieldKey: name,
        label: titleFromKey(name),
        xpath: `//${name}`,
        mandatory: minOccurs !== "0",
        occurs: maxOccurs === "unbounded" ? `${minOccurs}..n` : `${minOccurs}..${maxOccurs}`,
        dataType: mapType(type), schemaType: type,
      });
    }
    if (fields.length) {
      findings.push({
        severity: "warning",
        code: "unscoped_fields",
        message: "Could not find this schema's own message root (no <Document> wrapper); listing every element declared anywhere in the file instead of just this message's fields.",
      });
    }
  }
  if (!fields.length) {
    findings.push({
      severity: "error",
      code: "no_elements",
      message: "No xs:element declarations could be extracted. Supply a JSON Schema or custom field list for a complete model.",
    });
  }
  const ns = /targetNamespace="([^"]+)"/i.exec(content)?.[1];
  // Prefer a real ISO 20022 code ("pacs.028.001.03") over the bare root element's local
  // name: two versions of the same message (V02 vs V03) share that local name (e.g. both
  // are "FIToFIPmtStsReq"), and commitSchema()/catalogue.ts uses this msgType as the
  // persisted message-type code — falling back to rootName alone would make every version
  // of the same message collide under one code the same way the old "imported.xsd" default
  // made every uploaded XSD collide under one code.
  const isoCode = ISO_CODE_RE.exec(ns || "")?.[1]?.toLowerCase() || ISO_CODE_RE.exec(content)?.[1]?.toLowerCase();
  const msgType = isoCode || rootName || /<(?:xs|xsd):element[^>]*name="(pain|pacs|camt)[^"]*"/i.exec(content)?.[1];
  return {
    format: "xsd",
    confidence: fields.length ? 0.75 : 0.4,
    msgType: msgType || "imported.xsd",
    namespace: ns,
    version: "1",
    name: rootName ? titleFromKey(rootName) : "Imported XSD",
    fieldCount: fields.length,
    fields,
    ...(model ? { groups: model.groups } : {}),
    findings,
  };
}

/**
 * Field keys identify a field within its message type (message_fields is unique on
 * it), but element and property names repeat across branches: Dbtr/Nm and Cdtr/Nm,
 * amount/value and unitPrice/value. Every occurrence of a repeated name is qualified by
 * as many parent path segments as it takes to be unique (Dbtr_Nm, Cdtr_Nm), so neither
 * silently overwrites the other on save. Names that occur once keep their bare key.
 */
function withUniqueFieldKeys(fields: ParsedField[]): ParsedField[] {
  const counts = new Map<string, number>();
  for (const f of fields) counts.set(f.fieldKey, (counts.get(f.fieldKey) || 0) + 1);
  const taken = new Set(fields.filter((f) => counts.get(f.fieldKey) === 1).map((f) => f.fieldKey));
  return fields.map((f) => {
    if (counts.get(f.fieldKey) === 1) return f;
    const segments = String(f.xpath || "").split("/").filter(Boolean).map((p) => p.replace(/^@/, ""));
    let key = f.fieldKey;
    for (let take = 2; take <= segments.length; take++) {
      key = segments.slice(-take).join("_");
      if (!taken.has(key)) break;
    }
    const stem = key;
    for (let n = 2; taken.has(key); n++) key = `${stem}_${n}`;
    taken.add(key);
    return { ...f, fieldKey: key };
  });
}

export function parseSchema(input: { fileName?: string; content: string }): ParseResult {
  const parsed = parseSchemaRaw(input);
  return { ...parsed, fields: withUniqueFieldKeys(parsed.fields) };
}

function parseSchemaRaw(input: { fileName?: string; content: string }): ParseResult {
  if (!input.content || !input.content.trim()) {
    return {
      format: "custom",
      confidence: 0,
      fieldCount: 0,
      fields: [],
      findings: [{ severity: "error", code: "empty", message: "Schema content is empty" }],
    };
  }
  const detected = detectFormat(input.fileName || "schema", input.content);
  if (detected.format === "json_schema" || detected.format === "openapi") {
    const parsed = parseJsonSchema(input.content);
    return { ...parsed, format: detected.format, confidence: detected.confidence };
  }
  if (detected.format === "xsd") {
    return { ...parseXsd(input.content), confidence: detected.confidence };
  }
  if (detected.format === "xml_instance") {
    return { ...parseXmlInstance(input.content), confidence: detected.confidence };
  }
  return { ...parseCustom(input.content), confidence: detected.confidence };
}
