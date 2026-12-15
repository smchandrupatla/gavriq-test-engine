/**
 * Structural XSD reader for Import Scheme.
 *
 * Reads every tag into an element tree first, then resolves each message field the way
 * a validator would: inline (anonymous) and named complex types, named simple types,
 * complexContent/simpleContent extension and restriction, groups, attributes and facets.
 * The older regex reader assumed every complexType was named and declared at schema
 * level (the ISO 20022 authoring style), so a hand-written XSD with inline types lost
 * most of its fields, and simpleContent amounts lost their Ccy attribute.
 */

import { defined } from "../kernel/assert.ts";

type XsdConstraints = {
  base?: string;
  maxLength?: number;
  minLength?: number;
  length?: number;
  pattern?: string;
  enum?: string[];
  minInclusive?: string;
  maxInclusive?: string;
  minExclusive?: string;
  maxExclusive?: string;
  totalDigits?: number;
  fractionDigits?: number;
};

export type XsdField = {
  name: string;
  /** Full instance path from the message root, attributes as ".../@Ccy". */
  xpath: string;
  mandatory: boolean;
  occurs: string;
  /** The XSD type the value is checked against: the named simple type, or the built-in. */
  typeName?: string;
  /** Built-in base type after following restrictions (string, decimal, dateTime, ...). */
  base: string;
  attribute: boolean;
  constraints: XsdConstraints;
};

/** An element with element content: the group around a set of fields. Fields are the
 *  leaves, so a group's own occurrence (CdtTrfTxInf 1..n) is recorded here. */
type XsdGroup = {
  name: string;
  /** Full instance path from the message root, like a field's. */
  xpath: string;
  mandatory: boolean;
  occurs: string;
};

export type XsdModel = { rootName: string; rootPath: string; namespace?: string; fields: XsdField[]; groups: XsdGroup[] };

type Node = { tag: string; attrs: Record<string, string>; children: Node[] };

const TAG_RE = /<(\/?)(?:[A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const ATTR_RE = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function parseTree(content: string): Node {
  const root: Node = { tag: "#document", attrs: {}, children: [] };
  const stack: Node[] = [root];
  const source = content.replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  for (const m of source.matchAll(TAG_RE)) {
    const [, closing, tag = "", rawAttrs, selfClosing] = m;
    if (closing) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of (rawAttrs || "").matchAll(ATTR_RE)) if (a[1]) attrs[a[1]] = a[2] ?? a[3] ?? "";
    const node: Node = { tag, attrs, children: [] };
    defined(stack.at(-1), "the open XML node").children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

/** The local part of a QName the caller has already checked is non-empty. */
function requiredLocal(qname: string): string {
  return defined(local(qname), "the local name of a non-empty QName");
}

function local(qname: string | undefined): string | undefined {
  if (!qname) return undefined;
  const i = qname.indexOf(":");
  return i >= 0 ? qname.slice(i + 1) : qname;
}

const BUILTINS = new Set([
  "string", "normalizedString", "token", "Name", "NCName", "ID", "IDREF", "language", "anyURI", "QName",
  "decimal", "integer", "int", "long", "short", "byte", "nonNegativeInteger", "positiveInteger", "nonPositiveInteger",
  "negativeInteger", "unsignedLong", "unsignedInt", "unsignedShort", "unsignedByte", "float", "double",
  "boolean", "date", "dateTime", "time", "gYear", "gYearMonth", "gMonth", "gMonthDay", "gDay", "duration",
  "base64Binary", "hexBinary", "anyType", "anySimpleType",
]);

// No depth or size limit on what a schema declares: recursion is stopped by the ancestry
// sets below (named types, group refs, element refs, attribute groups). MAX_FIELDS only
// guards the API against a pathological file; real schemas stay far below it.
const MAX_FIELDS = 100_000;

class Schema {
  readonly complexTypes = new Map<string, Node>();
  readonly simpleTypes = new Map<string, Node>();
  readonly elements = new Map<string, Node>();
  readonly groups = new Map<string, Node>();
  readonly attributeGroups = new Map<string, Node>();
  readonly topLevel: Node[] = [];
  readonly namespace?: string;
  readonly xsPrefixes = new Set<string>();

  constructor(readonly schema: Node) {
    this.namespace = schema.attrs.targetNamespace;
    for (const [key, value] of Object.entries(schema.attrs)) {
      if (key.startsWith("xmlns:") && value === "http://www.w3.org/2001/XMLSchema") this.xsPrefixes.add(key.slice(6));
    }
    for (const child of schema.children) {
      const name = child.attrs.name;
      if (!name) continue;
      if (child.tag === "complexType") this.complexTypes.set(name, child);
      else if (child.tag === "simpleType") this.simpleTypes.set(name, child);
      else if (child.tag === "group") this.groups.set(name, child);
      else if (child.tag === "attributeGroup") this.attributeGroups.set(name, child);
      else if (child.tag === "element") {
        this.elements.set(name, child);
        this.topLevel.push(child);
      }
    }
  }

  /** A type reference is built-in when it uses the XSD namespace prefix, or is unprefixed,
   *  a built-in name and not shadowed by a type this schema declares. */
  isBuiltin(qname: string): boolean {
    const i = qname.indexOf(":");
    const name = requiredLocal(qname);
    if (i >= 0) return this.xsPrefixes.has(qname.slice(0, i)) || (!this.complexTypes.has(name) && !this.simpleTypes.has(name) && BUILTINS.has(name));
    return BUILTINS.has(name) && !this.complexTypes.has(name) && !this.simpleTypes.has(name);
  }

  /** Follows a simple type's restriction chain to its built-in base, collecting facets
   *  (the most derived facet wins). */
  simple(node: Node | undefined, typeName: string | undefined, seen = new Set<string>()): { base: string; constraints: XsdConstraints } {
    if (!node) return { base: "string", constraints: {} };
    const restriction = node.children.find((c) => c.tag === "restriction");
    const union = node.children.find((c) => c.tag === "union" || c.tag === "list");
    if (!restriction) return { base: union ? "string" : "string", constraints: {} };
    let inherited: { base: string; constraints: XsdConstraints } = { base: "string", constraints: {} };
    const baseRef = restriction.attrs.base;
    if (baseRef) {
      const baseName = requiredLocal(baseRef);
      if (this.isBuiltin(baseRef)) inherited = { base: baseName, constraints: {} };
      else if (!seen.has(baseName)) {
        seen.add(baseName);
        inherited = this.simple(this.simpleTypes.get(baseName), baseName, seen);
      }
    } else {
      const inline = restriction.children.find((c) => c.tag === "simpleType");
      if (inline) inherited = this.simple(inline, undefined, seen);
    }
    const constraints: XsdConstraints = { ...inherited.constraints };
    const enums: string[] = [];
    for (const facet of restriction.children) {
      const value = facet.attrs.value;
      if (value === undefined) continue;
      switch (facet.tag) {
        case "enumeration": enums.push(value); break;
        case "pattern": constraints.pattern = value; break;
        case "maxLength": constraints.maxLength = Number(value); break;
        case "minLength": constraints.minLength = Number(value); break;
        case "length": constraints.length = Number(value); break;
        case "totalDigits": constraints.totalDigits = Number(value); break;
        case "fractionDigits": constraints.fractionDigits = Number(value); break;
        case "minInclusive": case "maxInclusive": case "minExclusive": case "maxExclusive":
          constraints[facet.tag] = value; break;
      }
    }
    if (enums.length) constraints.enum = enums;
    void typeName;
    return { base: inherited.base, constraints };
  }
}

type Collector = { schema: Schema; out: XsdField[]; groups: XsdGroup[] };

function occursOf(node: Node): { min: string; max: string } {
  return { min: node.attrs.minOccurs ?? "1", max: node.attrs.maxOccurs ?? "1" };
}

function occursLabel(min: string, max: string): string {
  return max === "unbounded" ? `${min}..n` : `${min}..${max}`;
}

function pushLeaf(c: Collector, name: string, xpath: string, mandatory: boolean, occurs: string, typeRef: string | undefined, inlineSimple: Node | undefined, attribute: boolean) {
  if (c.out.length >= MAX_FIELDS) return;
  let base = "string";
  let constraints: XsdConstraints = {};
  let typeName: string | undefined;
  if (inlineSimple) {
    ({ base, constraints } = c.schema.simple(inlineSimple, undefined));
  } else if (typeRef) {
    const name = requiredLocal(typeRef);
    typeName = name;
    if (c.schema.isBuiltin(typeRef)) base = name;
    else ({ base, constraints } = c.schema.simple(c.schema.simpleTypes.get(name), name));
  }
  c.out.push({ name, xpath, mandatory, occurs, typeName, base, attribute, constraints: { base, ...constraints } });
}

function walkAttributes(c: Collector, holder: Node, path: string, parentMandatory: boolean, depth: number, seenGroups = new Set<string>()) {
  for (const child of holder.children) {
    if (child.tag === "attribute") {
      const ref = local(child.attrs.ref);
      const decl = child.attrs.name ? child : undefined;
      const name = child.attrs.name || ref;
      if (!name) continue;
      const required = child.attrs.use === "required";
      const inline = (decl || child).children.find((x) => x.tag === "simpleType");
      pushLeaf(c, name, `${path}/@${name}`, parentMandatory && required, required ? "1..1" : "0..1", child.attrs.type, inline, true);
    } else if (child.tag === "attributeGroup" && child.attrs.ref && !seenGroups.has(requiredLocal(child.attrs.ref))) {
      const groupName = requiredLocal(child.attrs.ref);
      const group = c.schema.attributeGroups.get(groupName);
      if (group) walkAttributes(c, group, path, parentMandatory, depth + 1, new Set([...seenGroups, groupName]));
    }
  }
}

/** Walks a model group (sequence/choice/all/group ref) and emits each element it declares. */
function walkParticles(c: Collector, holder: Node, path: string, parentMandatory: boolean, optional: boolean, ancestry: Set<string>, depth: number) {
  for (const child of holder.children) {
    if (c.out.length >= MAX_FIELDS) return;
    if (child.tag === "element") walkElement(c, child, path, parentMandatory && !optional, ancestry, depth + 1);
    else if (child.tag === "sequence" || child.tag === "all") walkParticles(c, child, path, parentMandatory, optional || child.attrs.minOccurs === "0", ancestry, depth + 1);
    // Only one branch of a choice is present in an instance, so none is mandatory on its own.
    else if (child.tag === "choice") walkParticles(c, child, path, parentMandatory, true, ancestry, depth + 1);
    else if (child.tag === "group" && child.attrs.ref) {
      const groupName = requiredLocal(child.attrs.ref);
      const group = c.schema.groups.get(groupName);
      // A group that contains itself is invalid XSD; stop rather than loop.
      if (group && !ancestry.has(`group:${groupName}`)) walkParticles(c, group, path, parentMandatory, optional || child.attrs.minOccurs === "0", new Set([...ancestry, `group:${groupName}`]), depth + 1);
    }
  }
}

/** Emits the content of a complex type (named or inline) at `path`. Returns false when the
 *  type has no element or attribute content, so the caller records the element as a leaf. */
function walkComplex(c: Collector, type: Node, path: string, mandatory: boolean, ancestry: Set<string>, depth: number, leaf: () => void): void {
  const before = c.out.length;
  const simpleContent = type.children.find((x) => x.tag === "simpleContent");
  if (simpleContent) {
    // A value with attributes, e.g. <IntrBkSttlmAmt Ccy="EUR">10.00</IntrBkSttlmAmt>.
    const derivation = simpleContent.children.find((x) => x.tag === "extension" || x.tag === "restriction");
    leaf();
    if (derivation) walkAttributes(c, derivation, path, mandatory, depth);
    return;
  }
  const complexContent = type.children.find((x) => x.tag === "complexContent");
  if (complexContent) {
    const derivation = complexContent.children.find((x) => x.tag === "extension" || x.tag === "restriction");
    if (derivation) {
      const baseName = local(derivation.attrs.base);
      // A restriction restates the content it keeps, so only an extension inherits.
      if (derivation.tag === "extension" && baseName && !ancestry.has(baseName)) {
        const base = c.schema.complexTypes.get(baseName);
        if (base) walkComplex(c, base, path, mandatory, new Set([...ancestry, baseName]), depth + 1, () => undefined);
      }
      walkParticles(c, derivation, path, mandatory, false, ancestry, depth + 1);
      walkAttributes(c, derivation, path, mandatory, depth);
    }
  } else {
    walkParticles(c, type, path, mandatory, false, ancestry, depth + 1);
    walkAttributes(c, type, path, mandatory, depth);
  }
  if (c.out.length === before) leaf();
}

function walkElement(c: Collector, el: Node, parentPath: string, parentMandatory: boolean, ancestry: Set<string>, depth: number) {
  if (c.out.length >= MAX_FIELDS) return;
  const { min, max } = occursOf(el);
  let decl = el;
  if (el.attrs.ref) {
    const refName = requiredLocal(el.attrs.ref);
    const target = c.schema.elements.get(refName);
    // An element that contains itself (through its inline type) stops at the repeat.
    if (!target || ancestry.has(`element:${refName}`)) return;
    decl = target;
    ancestry = new Set([...ancestry, `element:${refName}`]);
  }
  const name = decl.attrs.name;
  if (!name) return;
  const path = `${parentPath}/${name}`;
  const mandatory = parentMandatory && min !== "0";
  const occurs = occursLabel(min, max);
  const inlineComplex = decl.children.find((x) => x.tag === "complexType");
  const inlineSimple = decl.children.find((x) => x.tag === "simpleType");
  const typeRef = decl.attrs.type;
  const before = c.out.length;
  let wasLeaf = false;
  const leaf = (ref = typeRef) => { wasLeaf = true; pushLeaf(c, name, path, mandatory, occurs, ref, inlineSimple, false); };
  // An element whose content turned out to be fields (not a value of its own) is a group.
  const group = () => { if (!wasLeaf && c.out.length > before && c.groups.length < MAX_FIELDS) c.groups.push({ name, xpath: path, mandatory, occurs }); };
  if (inlineComplex) { walkComplex(c, inlineComplex, path, mandatory, ancestry, depth, () => leaf(simpleValueType(c.schema, inlineComplex))); group(); return; }
  const typeName = local(typeRef);
  const type = typeRef && typeName && !c.schema.isBuiltin(typeRef) ? c.schema.complexTypes.get(typeName) : undefined;
  if (typeName && type) {
    if (ancestry.has(typeName)) return leaf(); // recursive type: stop here
    walkComplex(c, type, path, mandatory, new Set([...ancestry, typeName]), depth, () => leaf(simpleValueType(c.schema, type)));
    group();
    return;
  }
  leaf();
}

/** The value type of a simpleContent complex type (following complexType bases). */
function simpleValueType(schema: Schema, type: Node, seen = new Set<string>()): string | undefined {
  const sc = type.children.find((x) => x.tag === "simpleContent");
  const derivation = sc?.children.find((x) => x.tag === "extension" || x.tag === "restriction");
  const base = derivation?.attrs.base;
  if (!base) return undefined;
  const name = requiredLocal(base);
  const baseType = schema.complexTypes.get(name);
  if (baseType && !seen.has(name)) {
    seen.add(name);
    return simpleValueType(schema, baseType, seen);
  }
  return base;
}

/**
 * The message root: the one schema-level element (the ISO 20022 "Document" wrapper when
 * present). Several unrelated schema-level elements mean a field-list style XSD, so each
 * is read as its own root and the fields are combined.
 */
export function readXsd(content: string): XsdModel | null {
  const doc = parseTree(content);
  const schemaNode = doc.children.find((n) => n.tag === "schema");
  if (!schemaNode) return null;
  const schema = new Schema(schemaNode);
  if (!schema.topLevel.length) return null;
  const referenced = new Set<string>();
  const collectRefs = (n: Node) => { if (n.tag === "element" && n.attrs.ref) referenced.add(requiredLocal(n.attrs.ref)); n.children.forEach(collectRefs); };
  schemaNode.children.forEach(collectRefs);
  const documentRoot = schema.topLevel.find((e) => e.attrs.name === "Document");
  const roots = documentRoot
    ? [documentRoot]
    : schema.topLevel.filter((e) => e.attrs.name === undefined || !referenced.has(e.attrs.name));
  const out: XsdField[] = [];
  const c: Collector = { schema, out, groups: [] };
  for (const root of roots.length ? roots : schema.topLevel) walkElement(c, root, "", true, new Set(), 0);
  if (!out.length) return null;
  const single = roots.length === 1 ? (roots[0]?.attrs.name ?? "") : "";
  // For the Document wrapper, the message is its single child (FIToFIPmtStsReq, ...).
  let rootName = single;
  if (single === "Document") {
    const second = out[0]?.xpath.split("/")[2];
    if (second && out.every((f) => f.xpath.split("/")[2] === second)) rootName = second;
  }
  return { rootName, rootPath: single ? `/${single}` : "", namespace: schema.namespace, fields: out, groups: c.groups };
}
