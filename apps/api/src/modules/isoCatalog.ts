import { parseSchema } from "./schemaParser.ts";
import type { CatalogFieldSeed, CatalogTypeSeed } from "./catalogue.ts";
import { ISO_CATALOG } from "./catalogue.ts";
import { officialIndex, officialMessage } from "./isoOfficial.ts";

const CODE = /\b([a-z]{4}\.\d{3}\.\d{3}\.\d{2})\b/i;

export function inferIsoCode(text: string) {
  const match = String(text || "").match(CODE);
  return match?.[1]?.toLowerCase();
}

export function familyFromCode(code: string) {
  return String(code || "").split(".")[0] || "custom";
}

function versionFromCode(code: string) {
  const parts = String(code || "").split(".");
  return parts[3] || "01";
}

export function parseMarkdownCatalogue(markdown: string, fileName = "definition.md"): CatalogTypeSeed {
  const code = inferIsoCode(`${fileName}\n${markdown}`) || "custom.message.001.01";
  const nameMatch = markdown.match(/^#\s+(.+)$/m);
  const fields: CatalogFieldSeed[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const cells = line.split("|").map((cell) => cell.trim()).filter(Boolean);
    if (cells.length < 3) continue;
    const [firstCell, secondCell] = cells;
    if (firstCell === undefined || /^-+$/.test(firstCell) || /^(xpath|field|element)$/i.test(firstCell)) continue;
    const xpath = cells.find((cell) => cell.startsWith("/")) || `/${firstCell}`;
    const key = xpath.split("/").filter(Boolean).pop()?.replace(/@/, "") || firstCell;
    const typeCell = cells.find((cell) => /text|amount|iban|bic|date|currency|country|number/i.test(cell)) || "text";
    const required = cells.some((cell) => /^(1|m|mandatory|required)$/i.test(cell));
    fields.push({
      id: key.replace(/[^A-Za-z0-9]/g, "").replace(/^[0-9]/, "f$&") || `f${fields.length + 1}`,
      label: secondCell && !secondCell.startsWith("/") ? secondCell : key,
      xpath,
      type: typeCell.toLowerCase().includes("amt") ? "amount" : typeCell.toLowerCase(),
      required,
      occurs: required ? "1" : "0..1",
      group: xpath.includes("GrpHdr") ? "Group header" : xpath.includes("PmtInf") ? "Payment" : "Body",
      description: cells.slice(2).filter((cell) => !cell.startsWith("/")).join(" · ") || undefined,
    });
  }
  return {
    code,
    name: nameMatch?.[1]?.trim() || code,
    family: familyFromCode(code),
    version: versionFromCode(code),
    format: "xml",
    catalog: "iso20022",
    fields,
  };
}

// Matches the official ISO 20022 Message Definition Report prose style, e.g.
// "MessageIdentification <MsgId> [1..1] Text 18" — a label, a tag in angle
// brackets, an occurrence range, a type, and an optional max length. This is
// distinct from parseMarkdownCatalogue's pipe-delimited table format.
const MDR_FIELD = /([A-Za-z][\w ]*?)\s*<([A-Za-z0-9]+)>\s*\[(\d+)\.\.(\d+|n)\]\s*([A-Za-z]+)(?:\s+(\d+))?/g;

export function parseMdrStructure(text: string, _code = ""): CatalogFieldSeed[] {
  const fields: CatalogFieldSeed[] = [];
  MDR_FIELD.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MDR_FIELD.exec(text))) {
    const [, label = "", tag = "", min = "0", max = "1", typeWord = "text"] = match;
    const required = Number(min) >= 1;
    fields.push({
      id: tag,
      label: label.trim() || tag,
      xpath: `/${tag}`,
      type: /amt|amount/i.test(typeWord) ? "amount" : typeWord.toLowerCase(),
      required,
      occurs: `${min}..${max}`,
    } as CatalogFieldSeed & { occurs: string });
  }
  return fields;
}

export function parseIsoSource(input: { fileName: string; content: string }) {
  const name = input.fileName.toLowerCase();
  if (name.endsWith(".md") || name.endsWith(".markdown") || input.content.trim().startsWith("#")) {
    const seed = parseMarkdownCatalogue(input.content, input.fileName);
    return {
      format: "markdown" as const,
      code: seed.code,
      name: seed.name,
      family: seed.family,
      version: seed.version,
      fieldCount: seed.fields.length,
      fields: seed.fields,
      groups: [] as Array<{ name: string; xpath: string; mandatory: boolean; occurs: string }>,
      findings: seed.fields.length ? [] : [{ severity: "warning" as const, code: "no_fields", message: "No markdown field rows found" }],
    };
  }
  const parsed = parseSchema(input);
  const code = inferIsoCode(`${input.fileName} ${parsed.msgType || ""} ${parsed.namespace || ""}`) || parsed.msgType || "custom.message";
  return {
    format: parsed.format,
    code,
    name: parsed.name || parsed.msgType || input.fileName,
    family: familyFromCode(inferIsoCode(input.fileName) || parsed.msgType || "custom"),
    version: parsed.version || versionFromCode(inferIsoCode(input.fileName) || ""),
    fieldCount: parsed.fieldCount,
    fields: parsed.fields.map((field) => ({
      id: field.fieldKey,
      label: field.label,
      xpath: field.xpath || `/${field.fieldKey}`,
      type: field.dataType,
      required: field.mandatory,
      occurs: field.occurs,
      group: field.groupName,
      description: field.description,
      schemaType: field.schemaType, maxLength: field.maxLength, minLength: field.minLength, enumeration: field.enumeration, pattern: field.pattern,
    })),
    groups: parsed.groups || [],
    findings: parsed.findings,
  };
}

export function defaultRulesForFields(fields: Array<{ id: string; type: string; label: string }>) {
  return fields.map((field) => {
    if (field.type === "amount") return { name: `${field.label} range`, fieldType: "amount", constraintKind: "range", constraint: { min: 0.01, max: 1000000 } };
    if (field.type === "currency") return { name: `${field.label} enum`, fieldType: "currency", constraintKind: "enum", constraint: { values: ["AUD", "USD", "EUR", "GBP", "SGD"] } };
    if (field.type === "country") return { name: `${field.label} enum`, fieldType: "country", constraintKind: "enum", constraint: { values: ["AU", "SG", "GB", "US", "DE"] } };
    return { name: `${field.label} present`, fieldType: field.type, constraintKind: "fixed", constraint: { value: "" } };
  });
}

function seedToCatalogRow(type: CatalogTypeSeed) {
  return {
    code: type.code,
    name: type.name,
    family: type.family,
    version: type.version,
    fieldCount: type.fields.length,
    mandatoryCount: type.fields.filter((field) => field.required).length,
    optionalCount: type.fields.filter((field) => !field.required).length,
    xpaths: type.fields.map((field) => field.xpath),
  };
}

// Official ISO 20022 messages (backed by the real Message Definition Report)
// take precedence over the hand-authored demo seeds in ISO_CATALOG, so a
// lookup by code always prefers the authoritative field model when one exists.
export function catalogIndex() {
  const official = officialIndex();
  const officialCodes = new Set(official.map((row) => row.code));
  const demo = ISO_CATALOG.filter((type) => !officialCodes.has(type.code)).map(seedToCatalogRow);
  return [...official, ...demo];
}

export function catalogMessage(code: string) {
  const official = officialMessage(code);
  if (official) {
    return {
      code: official.code,
      name: official.code,
      family: familyFromCode(official.code),
      version: versionFromCode(official.code),
      fieldCount: official.fieldCount,
      mandatoryCount: official.mandatory,
      optionalCount: official.fieldCount - official.mandatory,
      xpaths: official.fields.map((field) => field.xpath),
    };
  }
  const seed = ISO_CATALOG.find((type) => type.code === code);
  return seed ? seedToCatalogRow(seed) : undefined;
}
