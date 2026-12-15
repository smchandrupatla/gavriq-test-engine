import { createHash, randomUUID } from "node:crypto";
import type pg from "pg";
import { etagFrom } from "../kernel/ids.ts";
import { writeAudit } from "./audit.ts";
import { auditedUpdate } from "./auditedUpdate.ts";
import { withTenant, type TenantScope } from "../db/pool.ts";
import { collectDependents, findSchemeDependents, schemeInUseMessage } from "./schemeDependents.ts";
import { defaultRulesForFields, familyFromCode, inferIsoCode, parseIsoSource, parseMdrStructure } from "./isoCatalog.ts";
import { businessName, fieldBusinessLabel } from "./isoBusinessNames.ts";
import { parseSchema } from "./schemaParser.ts";
import { isFlatEnvelope, normalizeFlatEnvelope } from "./flatSchemaLegacy.ts";

export type SourceFile = { fileName: string; content: string };

export type ImportJob = {
  id: string;
  status: "parsed" | "stored" | "failed";
  family: string;
  code: string;
  name: string;
  /** Groups every version of "the same schema" together. A new upload is its own family
   *  root (schemaFamilyId === id); a schema registered as a new version of an existing one
   *  (storeImportJob's newVersionOf) inherits that schema's family id. See migration 090. */
  schemaFamilyId: string;
  /** 1-based sequence within schemaFamilyId, assigned by storeImportJob -- never client-supplied. */
  schemaVersion: number;
  /** The wizard's own 3-way format (flat | xml | json) -- xsd and xml instance uploads share
   *  the "xml" bucket, same as Create Schema's and Import Scheme's own format radio. Nullable:
   *  a row registered before this field existed classifies lazily, see inferSchemeFormat(). */
  format?: SchemeFormat | null;
  /** How this scheme reached the catalogue -- "create" (Create Schema), "import" (Import
   *  Scheme, file or URL), "convert" (Schema Converter's handoff), "definition" (Import
   *  message definition's bundle, which embeds a scheme alongside the definition it built).
   *  Null for a row registered before this field existed, or a direct API caller that never
   *  declared one. */
  via?: "create" | "import" | "convert" | "definition" | null;
  fieldCount: number;
  mandatoryCount: number;
  files: Array<{ kind: "xsd" | "markdown" | "original"; fileName: string; size: number; sha256: string }>;
  fields: Array<{ id: string; label: string; xpath: string; type: string; required: boolean; occurs: string; schemaType?: string; maxLength?: number; minLength?: number; minimum?: number; maximum?: number; enumeration?: string[]; pattern?: string; valueConstraints?: Record<string, unknown>; /** Which record type this field belongs to, for a multi-record flat envelope (schema.records present); absent for a single-record schema. */ recordName?: string }>;
  rules: Array<{ name: string; fieldType: string; constraintKind: string; constraint: Record<string, unknown> }>;
  constraints: string[];
  findings: Array<{ severity: string; code: string; message: string }>;
  tenantId?: string | null;
};

const jobs = new Map<string, ImportJob & { blobs: Record<string, string> }>();

function sha(content: string) {
  return createHash("sha256").update(content).digest("hex");
}

function constraintsFromMarkdown(markdown: string) {
  const found = markdown.match(/\bC\d+\s+[A-Z][A-Za-z0-9]+[^\n.]{0,180}/g) || [];
  return [...new Set(found.map((row) => row.replace(/\s+/g, " ").trim()))].slice(0, 40);
}

function parseJsonSchema(file: SourceFile) {
  try {
    const schema = JSON.parse(file.content);
    // A multi-record flat envelope (a header/detail/trailer batch sharing one file) has no
    // single top-level "fields"/"schema" to normalize -- each entry in "records" carries its
    // own. normalizeFlatEnvelope() stays single-record-only (flatSchemaLegacy.ts), so this is
    // handled directly here: each record is parsed as its own schema and every field is
    // tagged with the record it belongs to (field.recordName), so a future Designer/Structure
    // view can group by record -- nothing reads recordName yet.
    if (isFlatEnvelope(schema) && Array.isArray(schema.records)) {
      const records = schema.records as Array<{ name: string; matchValue: string; schema: Record<string, unknown> }>;
      const fields: ImportJob["fields"] = [];
      const findings: ImportJob["findings"] = [];
      for (const record of records) {
        // One malformed record must not discard every other, already-parsed record: each
        // gets its own try/catch instead of letting one throw past the whole loop.
        try {
          const parsed = parseSchema({ fileName: "schema.json", content: JSON.stringify(record.schema) });
          for (const f of parsed.fields) {
            fields.push({
              id: `${record.name}.${f.fieldKey}`, label: f.label, xpath: `/${record.name}${f.xpath || `/${f.fieldKey}`}`,
              type: f.dataType, required: f.mandatory, occurs: f.occurs, schemaType: f.schemaType,
              maxLength: f.maxLength, minLength: f.minLength, minimum: f.minimum, maximum: f.maximum,
              pattern: f.pattern, enumeration: f.enumeration, valueConstraints: f.constraints,
              recordName: record.name,
            });
          }
          findings.push(...parsed.findings);
        } catch (error) {
          findings.push({ severity: "error", code: "invalid-record-schema", message: `Record ${record.name}: ${(error as Error).message}` });
        }
      }
      const effectiveTitle = (typeof schema.name === "string" && schema.name) || file.fileName;
      return {
        code: inferIsoCode(`${file.fileName} ${effectiveTitle}`) || effectiveTitle || file.fileName.replace(/\.[^.]+$/, ""),
        name: effectiveTitle,
        fields,
        findings,
      };
    }
    // Flat definitions keep both their ordered layout and the canonical field schema.
    // Parse the embedded schema for Designer, while storing the original file unchanged.
    const flat = isFlatEnvelope(schema);
    const normalizedFlat = flat ? normalizeFlatEnvelope(schema) : null;
    const definition = normalizedFlat ? normalizedFlat.schema || {
      type: 'object',
      properties: Object.fromEntries(normalizedFlat.fields.map((f) => {
        const { name, required, width, type, ...facets } = f;
        return [name, {
          ...facets,
          type: type === 'decimal' ? 'number' : type === 'date' ? 'string' : type || 'string',
          ...(type === 'date' ? { format: 'date' } : {}),
          ...(width != null ? { maxLength: width } : {}),
        }];
      })),
      required: normalizedFlat.fields.filter((f) => f.required).map((f) => f.name),
    } : schema;
    const parsed = parseSchema({ fileName: 'schema.json', content: JSON.stringify(definition) });
    const fields = parsed.fields.map(f => ({
      id: f.fieldKey, label: f.label, xpath: f.xpath || `/${f.fieldKey}`, type: f.dataType,
      required: f.mandatory, occurs: f.occurs, schemaType: f.schemaType,
      maxLength: f.maxLength, minLength: f.minLength, minimum: f.minimum, maximum: f.maximum,
      pattern: f.pattern, enumeration: f.enumeration,
      valueConstraints: f.constraints,
    }));
    // For a flat envelope, schema.name/schema.$id/schema.title (if present at all) describe
    // the record ROOT, not the user's chosen schema title -- that lives on the embedded
    // schema.schema (schemaConverter.ts's flat target writes { name: rootName, ..., schema:
    // <the actual titled schema> }). Resolve the title/id from there first, falling back to
    // the root name only for the older schemaBuilder.ts shape, which never had a title
    // distinct from its root name to begin with.
    const effectiveTitle = normalizedFlat ? (definition.title || normalizedFlat.name) : schema.title;
    const effectiveId = flat ? definition.$id : schema.$id;
    return {
      code: inferIsoCode(`${file.fileName} ${effectiveId || ""} ${effectiveTitle || ""}`) || effectiveTitle || file.fileName.replace(/\.[^.]+$/, ""),
      name: effectiveTitle || file.fileName,
      fields,
      findings: parsed.findings,
    };
  } catch (error) {
    return { code: file.fileName, name: file.fileName, fields: [], findings: [{ severity: "error", code: "invalid-json", message: (error as Error).message }] };
  }
}

/** A flat-file schema upload: a delimited text file whose first row names the columns.
 *  This extension list is mirrored (not imported -- this module is server-only) by
 *  import-schema-fix.js's detectFormatFromFileName(), which auto-pre-selects Import Scheme's
 *  Source format dropdown from the chosen file's extension (owner decision, 2026-11-04). The
 *  client copy only affects which option is pre-highlighted -- checkSchemaUsable() below stays
 *  authoritative for every recognized extension regardless of what the dropdown said (see
 *  applyDeclaredFormat()'s own comment for the one case the declared format actually changes:
 *  a file with no recognized extension at all). Still: a future edit here should check that
 *  file's copy of this list too, so the pre-selection doesn't quietly start guessing wrong. */
export function isFlatUpload(fileName: string) {
  return /\.(csv|tsv|dat|flat)$/i.test(fileName || "");
}

/** The scheme's own 3-way format bucket -- Create Schema's and Import Scheme's format radio,
 *  and Scheme Definitions' ?startFormat= filter, all share this exact vocabulary. The single
 *  place either should be checked against, so a fourth bucket (or a typo in one of these
 *  three) only needs changing here. */
const SCHEME_FORMATS = ["flat", "xml", "json"] as const;
export type SchemeFormat = (typeof SCHEME_FORMATS)[number];

/** Import Scheme's own sourceFormat list box (Configuration > List boxes) still offers "xsd"
 *  and "xml" as two separate declared values (an XSD schema file vs. an XML instance file);
 *  Create Schema's simpler 3-way format radio only has "xml" for both. Both normalize to the
 *  same "xml" bucket -- which wizard tile edits either kind is the same one regardless of that
 *  distinction. Returns null for anything outside SCHEME_FORMATS (including "xsd" once
 *  normalized, which is never itself a member), so a caller falls back to inferring instead. */
function normalizeDeclaredFormat(declared: string | undefined): SchemeFormat | null {
  const value = String(declared || "").toLowerCase().replace(/^xsd$/, "xml");
  return (SCHEME_FORMATS as readonly string[]).includes(value) ? (value as SchemeFormat) : null;
}

/** Classifies a stored schema into the same 3-way format (flat | xml | json) Create Schema's
 *  and Import Scheme's own format radio already use, for a row that did not arrive with an
 *  explicit declared format (a legacy row predating the format column, or a direct API
 *  caller that never set body.format). xsd and xml instance files share the "xml" bucket, the
 *  same bucketing the UI already applies -- there is no separate "xsd" format in this scheme.
 *  Needs real content to tell flat-envelope-as-.json apart from an ordinary JSON Schema file;
 *  given none (content fetch failed, or none was ever kept), returns null rather than
 *  guessing "json" -- a wrong confident guess is worse than an honest "unknown" for a filter
 *  the operator is relying on to actually narrow the list. */
export function inferSchemeFormat(fileName: string, content: string): SchemeFormat | null {
  if (isFlatUpload(fileName)) return "flat";
  if (!/\.json$/i.test(fileName)) return "xml";
  if (!content) return null;
  try {
    if (isFlatEnvelope(JSON.parse(content))) return "flat";
  } catch {
    /* not parseable JSON -- fall through to the json bucket; downstream parsing reports why */
  }
  return "json";
}

/** The Source format picked on Import Scheme decides how a file without a recognized
 *  extension (a .txt header row, say) is read: renamed to a .flat name so isFlatUpload()
 *  (and anything downstream keyed off the extension, including checkSchemaUsable() below)
 *  classifies it the same way everywhere. A PEER REVIEW caught /uploads applying this and
 *  /validate-markdown not, so the identical payload could be classified "flat" by one route
 *  and "xsd" by the other for an ambiguously-named file -- both routes now call this. */
export function applyDeclaredFormat(file: SourceFile, declaredFormat: string): SourceFile {
  // Case-insensitive: a PEER REVIEW caught that /uploads lowercases body.format before this
  // point but /validate-markdown passed it through as received, so "Flat" (capitalized) would
  // have classified differently on the two routes. Normalising here, not at each call site,
  // means neither can forget it again.
  if (String(declaredFormat || "").toLowerCase() !== "flat" || isFlatUpload(file.fileName) || /\.(xsd|xml|json)$/i.test(file.fileName)) return file;
  return { ...file, fileName: `${file.fileName.replace(/\.[^./\\]*$/, "")}.flat` };
}

/** Each header column becomes one optional text field, in file order. Empty or duplicate
 *  column names are reported instead of silently dropped, and an unreadable header is an
 *  error finding with no fields (the caller never gets invented columns). */
function parseFlatSchema(file: SourceFile) {
  const header = String(file.content || "").replace(/^\uFEFF/, "").split(/\r?\n/).find((line) => line.trim() !== "") || "";
  const findings: Array<{ severity: string; code: string; message: string }> = [];
  const seen = new Set<string>();
  const fields: Array<{ id: string; label: string; xpath: string; type: string; required: boolean; occurs: string }> = [];
  (header.trim() ? header.split(/[,|;\t]/) : []).forEach((raw, index) => {
    const name = raw.trim().replace(/^["']|["']$/g, "").trim();
    if (!name) {
      findings.push({ severity: "warning", code: "empty-flat-column", message: `Column ${index + 1} has no name and was skipped` });
      return;
    }
    if (seen.has(name)) {
      findings.push({ severity: "warning", code: "duplicate-flat-column", message: `Column "${name}" appears more than once; only the first is kept` });
      return;
    }
    seen.add(name);
    fields.push({ id: name, label: name, xpath: `/${name}`, type: "text", required: false, occurs: "0..1" });
  });
  if (!fields.length) findings.push({ severity: "error", code: "empty-flat-header", message: "No header columns found in the first row" });
  return {
    code: inferIsoCode(file.fileName) || file.fileName.replace(/\.[^.]+$/, ""),
    name: file.fileName,
    fields,
    findings,
  };
}

/** True when at least one field sits below another element ("/Event/actor/userId"), i.e.
 *  the list carries an element tree rather than flat "//Tag" or "/Tag" paths. */
export function hasStructure(fields: Array<{ xpath?: string }>) {
  return fields.some((field) => /^\/?[^/]+\/[^/]/.test(String(field.xpath || "")));
}

export function mergeIsoUpload(input: { xsd?: SourceFile; markdown?: SourceFile; json?: SourceFile; name?: string; description?: string }) {
  const schemaFile = input.xsd || input.json;
  if (!schemaFile && !input.markdown) throw new Error("xsd, json, or markdown content is required");
  const isJson = Boolean(input.json) || /\.json$/i.test(schemaFile?.fileName || "");
  const isFlat = !isJson && isFlatUpload(schemaFile?.fileName || "");
  const flatParsed = schemaFile && isFlat ? parseFlatSchema(schemaFile) : null;
  const xsdParsed = schemaFile && !isJson && !isFlat ? parseIsoSource(schemaFile) : null;
  const jsonParsed = schemaFile && isJson ? parseJsonSchema(schemaFile) : null;
  const mdParsed = input.markdown ? parseIsoSource(input.markdown) : null;
  const mdFields = input.markdown ? parseMdrStructure(input.markdown.content, inferIsoCode(input.markdown.fileName) || "") : [];
  const code = inferIsoCode(`${schemaFile?.fileName || ""} ${input.markdown?.fileName || ""} ${xsdParsed?.code || ""} ${jsonParsed?.code || ""} ${flatParsed?.code || ""} ${mdParsed?.code || ""}`) || xsdParsed?.code || jsonParsed?.code || flatParsed?.code || mdParsed?.code || "custom.message";
  // MDR markdown only yields flat "/Tag" paths, so a schema file that resolved to a real
  // element tree wins; the markdown still supplies business labels for matching tags.
  const schemaFields = flatParsed?.fields || jsonParsed?.fields || xsdParsed?.fields || [];
  const structured = hasStructure(schemaFields);
  const mdLabels = new Map(mdFields.map((field) => [field.id, field.label]));
  const fields: ImportJob["fields"] = (structured || !mdFields.length ? (schemaFields.length ? schemaFields : mdParsed?.fields || []) : mdFields).map((field) => ({
    ...field,
    id: field.id,
    label: (structured && mdLabels.get(field.id)) || field.label,
    xpath: field.xpath,
    type: field.type,
    required: field.required,
    occurs: field.occurs || (field.required ? "1" : "0..1"),
  }));
  const findings = [...(xsdParsed?.findings || []), ...(jsonParsed?.findings || []), ...(flatParsed?.findings || []), ...(mdParsed?.findings || [])];
  return {
    code,
    name: input.name || mdParsed?.name || xsdParsed?.name || jsonParsed?.name || flatParsed?.name || code,
    description: input.description,
    family: familyFromCode(code),
    fields,
    rules: defaultRulesForFields(fields),
    constraints: input.markdown ? constraintsFromMarkdown(input.markdown.content) : [],
    findings,
  };
}

const SCHEMA_FORMAT_LABEL: Record<"xsd" | "json" | "flat", string> = { xsd: "XSD", json: "JSON Schema", flat: "flat-file" };

/** Shared by registerSignatures.ts (Validate) and registerIsoCatalog.ts (Confirm upload) --
 *  both need to answer "is this schema well-formed", and both must agree with what actually
 *  gets stored, so this runs the exact same mergeIsoUpload() pipeline storeImportBatch() uses
 *  (filename-extension format detection: .json -> JSON Schema, .csv/.tsv/.dat/.flat -> flat
 *  file via parseFlatSchema(), everything else -> XSD via parseIsoSource()), not the
 *  content-sniffing schemaParser.ts pipeline, which has no concept of flat/CSV schemas at all
 *  and would reject every one of them regardless of their actual content (a PEER REVIEW
 *  caught this reachable live: a flat-format upload 422'd on "Custom schema must be JSON with
 *  a fields array" even though storeImportBatch() would have parsed it successfully). */
// declaredFormat: the Source format the operator picked (body.format on both routes),
// applied via applyDeclaredFormat() before classifying -- baked in here, not left to each
// call site, so neither route can forget it and disagree with the other about an
// ambiguously-named file the way a PEER REVIEW caught /validate-markdown doing.
export function checkSchemaUsable(rawSchema: SourceFile, declaredFormat = "") {
  const schema = applyDeclaredFormat(rawSchema, declaredFormat);
  const format: "xsd" | "json" | "flat" = /\.json$/i.test(schema.fileName || "")
    ? "json"
    : isFlatUpload(schema.fileName || "")
      ? "flat"
      : "xsd";
  const merged = mergeIsoUpload(format === "json" ? { json: schema } : { xsd: schema });
  const blocking = merged.findings.filter((finding) => finding.severity === "error");
  const ok = blocking.length === 0 && merged.fields.length > 0;
  return {
    ok,
    format,
    formatLabel: SCHEMA_FORMAT_LABEL[format],
    fieldCount: merged.fields.length,
    findings: merged.findings,
    message: ok
      ? `Well-formed ${SCHEMA_FORMAT_LABEL[format]} schema. ${merged.fields.length} field${merged.fields.length === 1 ? "" : "s"} detected.`
      : blocking[0]?.message || "Schema did not produce a usable field list.",
  };
}

export function extractSchemaTags(schema: SourceFile, limit = 50) {
  const content = String(schema.content || "");
  const names: string[] = [];
  const seen = new Set<string>();
  const patterns = [
    /<(?:xs|xsd):element[^>]*\sname=["']([A-Za-z_][\w.-]*)["']/gi,
    /<(?:xs|xsd):attribute[^>]*\sname=["']([A-Za-z_][\w.-]*)["']/gi,
    /<(?:xs|xsd):complexType[^>]*\sname=["']([A-Za-z_][\w.-]*)["']/gi,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(content))) {
      const name = match[1];
      if (!name || seen.has(name) || /^(schema|element|complexType|simpleType)$/i.test(name)) continue;
      seen.add(name);
      names.push(name);
      if (names.length >= limit) return names;
    }
  }
  if (!names.length) {
    try {
      const json = JSON.parse(content);
      Object.keys((json && json.properties) || {}).forEach((key) => {
        if (!seen.has(key) && names.length < limit) {
          seen.add(key);
          names.push(key);
        }
      });
    } catch {
      /* not JSON */
    }
  }
  if (!names.length) {
    for (const match of content.matchAll(/<([A-Za-z_][\w.-]*)[\s>]/g)) {
      const name = match[1];
      if (name === undefined) continue;
      if (name.startsWith("xs") || name.startsWith("xsd") || seen.has(name)) continue;
      seen.add(name);
      names.push(name);
      if (names.length >= limit) break;
    }
  }
  return names;
}

export function markdownCoversXpaths(schema: SourceFile, markdown: SourceFile, limit = 50) {
  const examined = extractSchemaTags(schema, limit);
  const blob = `${markdown.fileName}\n${markdown.content || ""}`;
  const lower = blob.toLowerCase();
  const rows = examined.map((tag) => {
    const found = lower.includes(tag.toLowerCase());
    return { tag, xpath: "/" + tag, found };
  });
  const missing = rows.filter((row) => !row.found).map((row) => row.tag);
  return {
    ok: examined.length === 0 ? false : missing.length === 0,
    examined: examined.length,
    found: rows.filter((row) => row.found).length,
    missing,
    rows,
    message: missing.length
      ? "Tried to validate XPaths from the schema. Information about these XPaths is not available in the markdown: " + missing.slice(0, 12).join(", ")
      : examined.length
        ? "Markdown describes all " + examined.length + " examined schema tags."
        : "No tags could be read from the schema file.",
  };
}


export function pairMarkdown(schema: SourceFile, markdowns: SourceFile[]) {
  const code = inferIsoCode(schema.fileName) || inferIsoCode(schema.content);
  const named = code ? markdowns.find((file) => inferIsoCode(file.fileName) === code || inferIsoCode(file.content) === code) : undefined;
  if (named) return named;
  if (markdowns.length === 1) return markdowns[0];
  if (markdowns.length > 1) {
    return { fileName: "combined.md", content: markdowns.map((file) => `# ${file.fileName}\n${file.content}`).join("\n\n") };
  }
  return undefined;
}

export function schemaFingerprint(file: SourceFile) {
  return { fileName: file.fileName, sha256: sha(file.content || ""), size: (file.content || "").length };
}

/** Shared by registerIsoCatalog.ts (uploads) and registerSignatures.ts (validate-markdown) --
 *  was a private copy in registerIsoCatalog.ts until Validate also needed to emit audit
 *  events for the same "scheme" entity. entity.type is "scheme" (singular, matching the
 *  Scheme Definitions screen), not "schema" -- that name is already an unrelated, separate
 *  entity (the `schemas` table / entityLifecycle.ts's deleteSchema(), audited as
 *  resourceType "schema" too) with its own CRUD, confirmed while generalizing this entity's
 *  history onto assetActivity.ts (2026-11-06); reusing "schema" here would have silently
 *  merged two unrelated entities' histories.
 */
export async function emitImport(code: string, outcome: "success" | "failure" | "info", entity: { name?: string; id?: string }, payload?: Record<string, unknown>, origin = "api", actor?: { userId?: string; tenantId?: string }, pool?: pg.Pool | null) {
  try {
    const { emitDomainEvent, persistEmitted } = await import("./eventBus.ts");
    const event = emitDomainEvent({
      code,
      outcome,
      actor: actor || {},
      entity: { type: "scheme", name: entity.name, id: entity.id },
      payload,
      custom: { origin, "x-sandbench-origin": origin },
    });
    // GET /api/v1/events reads exclusively from application_events when a pool is configured
    // (registerEventRoutes.ts) -- the in-memory store alone, which is all the above call
    // leaves behind, is invisible there on any real (pool-backed) deployment.
    if (event && actor?.tenantId) await persistEmitted(pool ?? null, actor.tenantId, event);
  /* c8 ignore next 2 -- emitDomainEvent() has no throw path once eventBus.ts has loaded
     successfully once in this process (dynamic import() is cached, and every passing call
     above already does); only a broken/unbuilt eventBus.ts module in a real deployment,
     not anything a unit test can deliberately trigger, would reach this catch. */
  } catch {
  }
}

/** Duplicates are scoped to the caller's tenant: the same scope Scheme Definitions lists and
 * "Clear test data" deletes. A schema stored under another tenant, or an orphan row with no
 * tenant, is invisible to the caller and cannot be removed by them, so it must not block them. */
function findDuplicateSchema(file: SourceFile, tenantId: string | null = null) {
  const fingerprint = schemaFingerprint(file);
  for (const job of jobs.values()) {
    if ((job.tenantId ?? null) !== tenantId) continue;
    const hit = (job.files || []).find((stored) => stored.kind === "xsd" && stored.sha256 === fingerprint.sha256);
    if (hit) {
      return {
        existingJobId: job.id,
        existingName: hit.fileName,
        incomingName: file.fileName,
        sha256: fingerprint.sha256,
        code: job.code,
        existingScheme: job.name,
        existingVersion: job.schemaVersion || 1,
      };
    }
  }
  return null;
}

export async function findDuplicateSchemaStored(pool: pg.Pool | null | undefined, tenantId: string | null, file: SourceFile) {
  const memory = findDuplicateSchema(file, tenantId);
  if (memory) return memory;
  if (!pool) return null;
  const fingerprint = schemaFingerprint(file);
  try {
    const result = tenantId
      ? await pool.query(
          `SELECT job_id, file_name, checksum_sha256, msg_type_code
             FROM catalog_sources
            WHERE checksum_sha256 = $1 AND tenant_id = $2
            LIMIT 1`,
          [fingerprint.sha256, tenantId]
        )
      : await pool.query(
          `SELECT job_id, file_name, checksum_sha256, msg_type_code
             FROM catalog_sources
            WHERE checksum_sha256 = $1 AND tenant_id IS NULL
            LIMIT 1`,
          [fingerprint.sha256]
        );
    const row = result.rows[0];
    if (!row) return null;
    // KAN-2631: the refusal names the stored copy by its scheme name and version too, so a
    // separate, tenant-scoped lookup of the job row (best effort: a failure only drops them).
    let stored: { name?: string; schema_version?: number } | undefined;
    try {
      stored = tenantId
        ? (await pool.query(`SELECT name, schema_version FROM catalog_import_jobs WHERE id = $1 AND tenant_id = $2`, [row.job_id, tenantId])).rows?.[0]
        : (await pool.query(`SELECT name, schema_version FROM catalog_import_jobs WHERE id = $1 AND tenant_id IS NULL`, [row.job_id])).rows?.[0];
    } catch {
      stored = undefined;
    }
    return {
      existingJobId: row.job_id,
      existingName: row.file_name,
      incomingName: file.fileName,
      sha256: fingerprint.sha256,
      code: row.msg_type_code,
      existingScheme: stored?.name,
      existingVersion: stored?.schema_version,
    };
  } catch {
    return null;
  }
}

export function storeImportBatch(input: { schemas?: SourceFile[]; markdowns?: SourceFile[]; name?: string; description?: string; newVersionOf?: string; tenantId?: string | null; format?: string; via?: string; original?: SourceFile }) {
  const schemas = input.schemas || [];
  const markdowns = input.markdowns || [];
  if (!schemas.length && !markdowns.length) throw new Error("xsd, json, or markdown content is required");
  if (!schemas.length) {
    return markdowns.map((markdown) => storeImportJob({ markdown, name: input.name, description: input.description, format: input.format, via: input.via, original: input.original }));
  }
  // newVersionOf only ever targets one specific existing schema, so it applies to the first
  // (and, per the "one schema per import" rule enforced upstream, normally only) schema file
  // in the batch -- a second schema file in the same call always starts its own new family.
  return schemas.map((schema, index) => {
    const json = /\.json$/i.test(schema.fileName);
    return storeImportJob({
      xsd: json ? undefined : schema,
      json: json ? schema : undefined,
      markdown: pairMarkdown(schema, markdowns),
      name: input.name,
      description: input.description,
      newVersionOf: index === 0 ? input.newVersionOf : undefined,
      tenantId: input.tenantId,
      format: input.format,
      via: input.via,
      original: input.original,
    });
  });
}

/** Resolves the (schemaFamilyId, schemaVersion) a newly-created job should carry. No
 *  newVersionOf -- a brand-new schema is its own family root at version 1. With
 *  newVersionOf, the target job must exist and (if it carries a tenant at all) belong to
 *  the caller's tenant -- a cross-tenant newVersionOf throws rather than silently falling
 *  back to a new family, which would otherwise let one tenant silently detach from a
 *  family it tried to version. The new version number is one past the highest version
 *  already in that family (not necessarily the target job's own version -- versioning an
 *  older member of a family still produces the next number overall, so two versions can
 *  never collide).
 */
function resolveSchemaVersion(newId: string, newVersionOf: string | undefined, tenantId: string | null | undefined): { schemaFamilyId: string; schemaVersion: number } {
  if (!newVersionOf) return { schemaFamilyId: newId, schemaVersion: 1 };
  const target = jobs.get(newVersionOf);
  if (!target) throw Object.assign(new Error("newVersionOf schema not found"), { code: "not_found" });
  if (target.tenantId && tenantId && target.tenantId !== tenantId) {
    throw Object.assign(new Error("Cross-tenant newVersionOf is not allowed"), { code: "forbidden" });
  }
  const familyId = target.schemaFamilyId;
  const highest = [...jobs.values()].filter((job) => job.schemaFamilyId === familyId).reduce((max, job) => Math.max(max, job.schemaVersion || 1), 0);
  return { schemaFamilyId: familyId, schemaVersion: highest + 1 };
}

export function storeImportJob(input: { xsd?: SourceFile; markdown?: SourceFile; json?: SourceFile; name?: string; description?: string; newVersionOf?: string; tenantId?: string | null; format?: string; via?: string; original?: SourceFile }) {
  const merged = mergeIsoUpload(input);
  const id = `imp_${Date.now()}_${randomUUID()}_${merged.code.replaceAll(".", "_")}`;
  const { schemaFamilyId, schemaVersion } = resolveSchemaVersion(id, input.newVersionOf, input.tenantId);
  const files: ImportJob["files"] = [];
  const blobs: Record<string, string> = {};
  const schema = input.xsd || input.json;
  if (schema) {
    const kind = input.json || /\.json$/i.test(schema.fileName) ? "xsd" : "xsd";
    files.push({ kind, fileName: schema.fileName, size: schema.content.length, sha256: sha(schema.content) });
    blobs.xsd = schema.content;
  }
  if (input.markdown) {
    files.push({ kind: "markdown", fileName: input.markdown.fileName, size: input.markdown.content.length, sha256: sha(input.markdown.content) });
    blobs.markdown = input.markdown.content;
  }
  // The pre-conversion source (Schema Converter's handoff, via: "convert" only): kept under
  // the same generic multi-kind file mechanism xsd/markdown already use, so the existing
  // generic download route and persistImportJob's per-file persistence loop pick it up for
  // free -- no new storage path, just one more entry in files/blobs.
  if (input.original) {
    files.push({ kind: "original", fileName: input.original.fileName, size: input.original.content.length, sha256: sha(input.original.content) });
    blobs.original = input.original.content;
  }
  const format: ImportJob["format"] = normalizeDeclaredFormat(input.format) ?? (schema ? inferSchemeFormat(schema.fileName, schema.content) : null);
  const via: ImportJob["via"] = ["create", "import", "convert", "definition"].includes(String(input.via || "")) ? (input.via as "create" | "import" | "convert" | "definition") : null;
  const job: ImportJob & { blobs: Record<string, string> } = {
    id,
    status: "parsed",
    family: merged.family,
    code: merged.code,
    name: merged.name,
    schemaFamilyId,
    schemaVersion,
    format,
    via,
    fieldCount: merged.fields.length,
    mandatoryCount: merged.fields.filter((field) => field.required).length,
    files,
    fields: merged.fields,
    rules: merged.rules,
    constraints: merged.constraints,
    findings: merged.findings,
    blobs,
  };
  if (input.tenantId !== undefined) job.tenantId = input.tenantId;
  jobs.set(id, job);
  return job;
}

export async function persistImportJob(pool: pg.Pool | null | undefined, tenantId: string | null, job: ImportJob & { blobs?: Record<string, string> }) {
  if (!pool) return job;
  try {
    const etag = etagFrom(`${job.id}:${job.fieldCount}:${Date.now()}`);
    await pool.query(
      `INSERT INTO catalog_import_jobs (
         id, tenant_id, status, family_code, msg_type_code, name, field_count, findings, fields, files, constraints, rules, etag, schema_family_id, schema_version, format, via
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13,$14,$15,$16,$17)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         field_count = EXCLUDED.field_count,
         fields = EXCLUDED.fields,
         files = EXCLUDED.files,
         constraints = EXCLUDED.constraints,
         rules = EXCLUDED.rules,
         etag = EXCLUDED.etag,
         format = EXCLUDED.format,
         via = EXCLUDED.via`,
      [
        job.id,
        tenantId,
        "stored",
        job.family,
        job.code,
        job.name,
        job.fieldCount,
        JSON.stringify(job.findings),
        JSON.stringify(job.fields),
        JSON.stringify(job.files),
        JSON.stringify(job.constraints),
        JSON.stringify(job.rules),
        etag,
        job.schemaFamilyId || job.id,
        job.schemaVersion || 1,
        job.format ?? null,
        job.via ?? null,
      ]
    );
    for (const file of job.files) {
      const content = job.blobs?.[file.kind] || "";
      await pool.query(
        `INSERT INTO catalog_sources (id, tenant_id, file_name, format, msg_type_code, field_count, checksum_sha256, source_excerpt, job_id, kind, content_text, size_bytes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (id) DO UPDATE SET content_text = EXCLUDED.content_text, checksum_sha256 = EXCLUDED.checksum_sha256`,
        [
          `${job.id}_${file.kind}`,
          tenantId,
          file.fileName,
          file.kind,
          job.code,
          job.fieldCount,
          file.sha256,
          (content || "").slice(0, 400),
          job.id,
          file.kind,
          content || "",
          file.size,
        ]
      );
    }
    for (const [index, constraint] of job.constraints.entries()) {
      await pool.query(
        `INSERT INTO catalog_constraints (id, tenant_id, msg_type_code, code, body)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (id) DO UPDATE SET body = EXCLUDED.body`,
        [`${job.id}_c${index}`, tenantId, job.code, constraint.split(/\s+/)[0] || `C${index + 1}`, constraint]
      );
    }
    job.status = "stored";
    jobs.set(job.id, job as ImportJob & { blobs: Record<string, string> });
  } catch (error) {
    // Keep in-memory job for demo/tests, but surface why DB persist failed (missing migration, RLS, etc.).
    const message = error instanceof Error ? error.message : String(error);
    console.warn("persistImportJob failed; job remains status=parsed", job.id, message);
    (job as { persistError?: string }).persistError = message;
    jobs.set(job.id, job as ImportJob & { blobs: Record<string, string> });
  }
  return job;
}

/** tenantId, when given, both scopes the returned list (see listImportJobs) and is not
 * needed to scope the SQL itself: the in-memory `jobs` map is shared across every tenant's
 * requests within one server process (each entry already carries its own `tenantId`, set
 * at creation/persist time), so hydration always merges every DB row in — tenant filtering
 * happens once, at the point data is actually handed back to a specific request, in
 * listImportJobs()/designerTypes(). Without this, two tenants sharing the same process
 * could see each other's imported schemas: hydrateImportJobs() previously never selected
 * or restored `tenant_id` at all, so a job rehydrated after a cache reset/restart lost its
 * tenant attribution entirely, and listImportJobs()/designerTypes() never filtered by
 * tenant in the first place -- "Clear"/"Refresh sample data" correctly deleting one
 * tenant's rows could never make another tenant's (or a stale/orphaned) schema disappear
 * from what every tenant's Message Designer showed, because nothing was ever tenant-scoped.
 */
export async function hydrateImportJobs(pool: pg.Pool | null | undefined, tenantId?: string) {
  if (!pool) return listImportJobs(tenantId);
  try {
    const result = await pool.query(
      `SELECT id, tenant_id, status, family_code, msg_type_code, name, field_count, findings, fields, files, constraints, rules, schema_family_id, schema_version, format, via
       FROM catalog_import_jobs ORDER BY created_at DESC`
    );
    const storedIds = new Set(result.rows.map(row => row.id));
    for (const [id, job] of jobs) {
      if (job.status === "stored" && !storedIds.has(id)) jobs.delete(id);
    }
    for (const row of result.rows) {
      if (jobs.has(row.id)) continue;
      const blobs: Record<string, string> = {};
      try {
        const files = await pool.query(`SELECT kind, file_name, content_text FROM catalog_sources WHERE job_id = $1`, [row.id]);
        for (const file of files.rows) blobs[file.kind] = file.content_text || "";
      } catch {
        /* sources table may lack job_id on older DBs */
      }
      const files = typeof row.files === "string" ? JSON.parse(row.files) : row.files || [];
      // Legacy row, registered before the format column existed: classify lazily from its
      // stored primary file, same bucketing a fresh registration would have been given.
      // Recomputed on every hydrate rather than written back -- inferSchemeFormat() is cheap
      // (an extension check, at worst one JSON.parse), and a hydrate already only runs once
      // per job's lifetime in this process anyway (the `jobs.has(row.id)` guard above skips
      // every row already in memory).
      const primary = files.find((file: { kind: string; fileName: string }) => file.kind === "xsd");
      const format: ImportJob["format"] = row.format || (primary ? inferSchemeFormat(primary.fileName, blobs.xsd || "") : null);
      jobs.set(row.id, {
        id: row.id,
        tenantId: row.tenant_id ?? null,
        status: row.status || "stored",
        family: row.family_code || "custom",
        code: row.msg_type_code || row.id,
        name: row.name || row.msg_type_code,
        schemaFamilyId: row.schema_family_id || row.id,
        schemaVersion: Number(row.schema_version || 1),
        format,
        via: row.via || null,
        fieldCount: Number(row.field_count || 0),
        mandatoryCount: Array.isArray(row.fields) ? row.fields.filter((field: { required?: boolean }) => field.required).length : 0,
        files,
        fields: typeof row.fields === "string" ? JSON.parse(row.fields) : row.fields || [],
        rules: typeof row.rules === "string" ? JSON.parse(row.rules) : row.rules || [],
        constraints: typeof row.constraints === "string" ? JSON.parse(row.constraints) : row.constraints || [],
        findings: typeof row.findings === "string" ? JSON.parse(row.findings) : row.findings || [],
        blobs,
      });
      await restructureStoredJob(pool, row.id);
    }
  } catch {
    /* ignore missing table in unit tests */
  }
  return listImportJobs(tenantId);
}

/** Schemes imported before nested XSDs parsed properly were stored with flat "//Tag" or
 *  "/Tag" paths, so Scheme definitions' Tree and Diagram had nothing to nest. When the
 *  stored XSD source now yields an element tree, swap it in and save it back. Jobs whose
 *  source was never kept stay as they are; the console tells users to re-import those. */
async function restructureStoredJob(pool: pg.Pool, id: string) {
  const job = jobs.get(id) as (ImportJob & { blobs?: Record<string, string> }) | undefined;
  const xsd = job?.blobs?.xsd;
  if (!job || !xsd || hasStructure(job.fields)) return;
  const fileOf = (kind: string, fallback: string) => job.files.find((file) => file.kind === kind)?.fileName || fallback;
  const schemaName = fileOf("xsd", `${job.code}.xsd`);
  try {
    const schema = { fileName: schemaName, content: xsd };
    const json = /\.json$/i.test(schemaName);
    const merged = mergeIsoUpload({
      xsd: json ? undefined : schema,
      json: json ? schema : undefined,
      markdown: job.blobs?.markdown ? { fileName: fileOf("markdown", `${job.code}.md`), content: job.blobs.markdown } : undefined,
    });
    if (!hasStructure(merged.fields)) return;
    job.fields = merged.fields;
    job.rules = merged.rules;
    job.fieldCount = merged.fields.length;
    job.mandatoryCount = merged.fields.filter((field) => field.required).length;
    await pool.query(
      `UPDATE catalog_import_jobs SET fields = $2::jsonb, rules = $3::jsonb, field_count = $4 WHERE id = $1`,
      [id, JSON.stringify(job.fields), JSON.stringify(job.rules), job.fieldCount]
    );
  } catch (error) {
    console.warn("restructureStoredJob failed; keeping stored fields", id, error instanceof Error ? error.message : String(error));
  }
}

export function removeImportJobs(ids: string[]) {
  for (const id of ids) jobs.delete(id);
}

/** Remove one imported scheme from memory and, when a pool is present, from catalog tables. */
/**
 * Deletes an imported scheme (IMP-QW027): the database rows first, in one transaction with
 * its audit record, and the in-memory job only after the commit. A failure rolls back,
 * keeps the job and propagates, so the console never shows a delete that did not happen.
 * A legacy job with no tenant can be deleted only from the master tenant.
 */
async function assertSchemeUnused(pool: pg.Pool, scope: string, job: { id: string; code: string }, viewer?: TenantScope) {
  if (!scope) return;
  const dependents = await findSchemeDependents(pool, scope, job.id, viewer);
  if (!dependents.total) return;
  throw Object.assign(new Error(schemeInUseMessage(job.code, dependents)), { code: "in_use", schemeId: job.id, schemeCode: job.code, dependents });
}

/**
 * Throws an error with code "in_use" (carrying `dependents`) when a message definition, a
 * dataset or a data feeder was made from the scheme (KAN-2626): deleting it would leave them
 * pointing at nothing, so nothing is deleted. `viewer` is the caller's own data scope, used
 * only to decide which dependents may be named.
 */
export async function deleteImportedScheme(pool: pg.Pool | null | undefined, tenantId: string | null | undefined, id: string, actorUserId?: string, viewer?: TenantScope) {
  const job = jobs.get(id);
  if (!job) {
    const err = Object.assign(new Error("schema not found"), { code: "not_found" });
    throw err;
  }
  if (job.tenantId && tenantId && job.tenantId !== tenantId) {
    throw Object.assign(new Error("Cross-tenant catalogue delete is not allowed"), { code: "forbidden" });
  }
  if (pool) {
    if (!job.tenantId) {
      const master = tenantId ? await pool.query<{ is_master: boolean }>(`SELECT is_master FROM tenants WHERE id = $1`, [tenantId]) : null;
      if (!master?.rows[0]?.is_master) {
        throw Object.assign(new Error("This scheme has no tenant; only the master tenant can delete it"), { code: "forbidden" });
      }
    }
    // The audit row is under RLS, so the transaction runs in the owning tenant's scope.
    const scope = (job.tenantId || tenantId) as string;
    // KAN-2626: the dependents are looked up inside the delete transaction, before the first
    // DELETE, so nothing is removed when something was made from this scheme. The refusal is
    // then built (with only what the caller may view named) once the transaction has rolled back.
    let inUse = false;
    try {
      await withTenant(pool, scope, async (client) => {
        if (scope && (await collectDependents(client, scope, id)).length) {
          inUse = true;
          throw new Error("scheme in use");
        }
        await client.query(`DELETE FROM catalog_constraints WHERE id LIKE $1`, [`${id}_%`]);
        await client.query(`DELETE FROM catalog_sources WHERE job_id = $1`, [id]);
        if (job.tenantId) {
          await client.query(`DELETE FROM catalog_import_jobs WHERE id = $1 AND tenant_id = $2`, [id, job.tenantId]);
        } else {
          await client.query(`DELETE FROM catalog_import_jobs WHERE id = $1 AND tenant_id IS NULL`, [id]);
        }
        await writeAudit(client, {
          tenantId: scope,
          actorUserId: actorUserId ?? null,
          action: "catalog.scheme.delete",
          resourceType: "scheme",
          resourceId: id,
          detail: { code: job.code, family: job.family },
        });
      });
    } catch (error) {
      if (inUse) await assertSchemeUnused(pool, scope, job, viewer);
      throw error;
    }
  }
  jobs.delete(id);
  return { data: { deleted: true, id, code: job.code } };
}

/**
 * Bulk-deletes every imported scheme in one family (operator instruction, 2026-11-06:
 * "delete a family" on the Scheme Definitions family grid means deleting every scheme
 * currently grouped under it, since a family is a derived grouping, not a stored row of
 * its own). The built-in ISO 20022 catalogue entries sharing the same family label are
 * reference data held outside catalog_import_jobs entirely -- listImportJobs() already
 * excludes them -- so this only ever reaches rows the operator could already delete one
 * at a time. Reuses deleteImportedScheme()'s own per-row transaction and audit record for
 * every row, then writes one summary audit record, catalog.scheme.family_delete, naming
 * the family and how many schemes were removed -- the count the operator's confirmation
 * dialog promised. Not one big transaction: a failure partway through stops the loop and
 * rejects, leaving whatever was already removed removed (each already-deleted row's own
 * audit record is the trail for that partial progress); callers decide what to tell the
 * operator about a partial delete.
 *
 * PEER REVIEW raised that listImportJobs(tenantId)'s strict `job.tenantId === tenantId`
 * check (used below, same as deleteImportedScheme()'s own tenant check) also excludes a
 * legacy no-tenant scheme from a family delete. Checked: every listing that feeds the
 * family grid -- designerTypeSummaries()/designerTypes(), both called with the caller's
 * own tenantId, no seesAllData/master bypass -- excludes a no-tenant scheme from EVERY
 * operator's view the same way, including the master tenant's own. So a no-tenant scheme
 * can never actually appear grouped under a family on the grid in the first place, for
 * anyone, today; this function matches that existing listing behavior rather than
 * reaching schemes nobody could see as part of this family to begin with. If a future
 * change ever gives the master tenant a real "see no-tenant schemes" listing, this
 * function's filter needs revisiting alongside it, not in isolation.
 */
export async function deleteImportedSchemeFamily(
  pool: pg.Pool | null | undefined,
  tenantId: string | null | undefined,
  family: string,
  actorUserId?: string,
  viewer?: TenantScope
) {
  const targets = listImportJobs(tenantId ?? undefined).filter((job) => (job.family || "custom") === family);
  if (!targets.length) {
    throw Object.assign(new Error("No imported schemes in this family"), { code: "not_found" });
  }
  const deletedIds: string[] = [];
  const deletedCodes: string[] = [];
  // KAN-2626: every scheme is checked before the first is deleted, so a family with one scheme
  // in use is refused whole rather than half deleted.
  if (pool) for (const job of targets) await assertSchemeUnused(pool, (job.tenantId || tenantId) as string, job, viewer);
  for (const job of targets) {
    const result = await deleteImportedScheme(pool, tenantId, job.id, actorUserId, viewer);
    deletedIds.push(job.id);
    deletedCodes.push(result.data.code);
  }
  if (pool && tenantId) {
    await withTenant(pool, tenantId, async (client) => {
      await writeAudit(client, {
        tenantId,
        actorUserId: actorUserId ?? null,
        action: "catalog.scheme.family_delete",
        resourceType: "scheme_family",
        resourceId: family,
        detail: { family, count: deletedIds.length, codes: deletedCodes },
      });
    });
  }
  return { data: { deleted: true, family, count: deletedIds.length, ids: deletedIds } };
}

/**
 * Replaces an existing imported scheme's stored schema content in place (Piece 4 of the
 * Scheme Definitions detail-UX plan, idempotent-beaming-fern): until now, "editing" a scheme
 * has always meant delete + re-import -- this is the first real in-place update. The caller
 * (registerIsoCatalog.ts's new PUT route) is expected to have already run the new content
 * through checkSchemaUsable(), the same validation a new upload goes through; this function
 * does not re-validate, matching deleteImportedScheme()'s own division of labour (the route
 * authorizes and validates, this module does the mechanical work).
 *
 * Audits the change via auditedUpdate() with full before/after content -- not just a diff --
 * so assetActivity.getVersions() has real, meaningful snapshots for the first time, resolving
 * the open question the already-merged Notes+History+Versions plan left open: "schemes are
 * immutable-by-replace, so Version History may just show one version... unless this model
 * changes." A legacy no-tenant job can only be updated from the master tenant, the same rule
 * deleteImportedScheme() already enforces.
 */
export async function updateImportedScheme(
  pool: pg.Pool | null | undefined,
  tenantId: string | null | undefined,
  id: string,
  input: { xsd?: SourceFile; json?: SourceFile; format?: string; name?: string },
  actorUserId?: string
) {
  const job = jobs.get(id);
  if (!job) {
    const err = Object.assign(new Error("schema not found"), { code: "not_found" });
    throw err;
  }
  // PEER REVIEW: deleteImportedScheme()'s own check (`job.tenantId && tenantId && ...`) lets
  // a falsy caller tenantId short-circuit past it entirely. Every GET route guarding this
  // same job.tenantId (registerIsoCatalog.ts's /:id, /files/:kind, /tree, /structure) uses the
  // stricter form below -- a new mutating route must be at least as strict as the read-side
  // guards on the resource it is about to overwrite, not weaker.
  if (job.tenantId && job.tenantId !== tenantId) {
    throw Object.assign(new Error("Cross-tenant catalogue update is not allowed"), { code: "forbidden" });
  }
  const schema = input.xsd || input.json;
  if (!schema) {
    throw Object.assign(new Error("xsd or json content is required"), { code: "validation" });
  }
  if (pool) {
    if (!job.tenantId) {
      const master = tenantId ? await pool.query<{ is_master: boolean }>(`SELECT is_master FROM tenants WHERE id = $1`, [tenantId]) : null;
      if (!master?.rows[0]?.is_master) {
        throw Object.assign(new Error("This scheme has no tenant; only the master tenant can update it"), { code: "forbidden" });
      }
    }
  }

  // Full snapshot before the change, not just a diff -- the same "whole row to before_state/
  // after_state" shape auditedUpdate() already gives every other audited entity in this app.
  const before = {
    name: job.name,
    format: job.format ?? null,
    fieldCount: job.fieldCount,
    mandatoryCount: job.mandatoryCount,
    fields: job.fields,
    constraints: job.constraints,
    content: job.blobs.xsd ?? null,
  };

  // PEER REVIEW: pass the scheme's EXISTING markdown (if any) back through mergeIsoUpload()
  // alongside the new schema content, so an edit re-derives constraints from the same
  // markdown this scheme already had instead of silently wiping them to []. This route has
  // no way to replace the markdown itself (out of this piece's scope -- only the schema
  // content is editable here); markdownFile stays undefined, and constraints stay [], when
  // the scheme never had markdown to begin with.
  const markdownMeta = job.files.find((file) => file.kind === "markdown");
  const markdownFile: SourceFile | undefined = job.blobs.markdown
    ? { fileName: markdownMeta?.fileName || `${job.code}.md`, content: job.blobs.markdown }
    : undefined;
  const merged = mergeIsoUpload(input.json ? { json: schema, markdown: markdownFile } : { xsd: schema, markdown: markdownFile });
  const format: ImportJob["format"] = normalizeDeclaredFormat(input.format) ?? inferSchemeFormat(schema.fileName, schema.content);
  const name = input.name?.trim() || job.name;
  const primaryFile = job.files.find((file) => file.kind === "xsd");
  const fileName = schema.fileName || primaryFile?.fileName || `${job.code}.${format === "json" ? "json" : format === "flat" ? "flat" : "xsd"}`;
  const fieldCount = merged.fields.length;
  const mandatoryCount = merged.fields.filter((field) => field.required).length;
  const nextFiles: ImportJob["files"] = primaryFile
    ? job.files.map((file) => (file.kind === "xsd" ? { kind: "xsd", fileName, size: schema.content.length, sha256: sha(schema.content) } : file))
    : [{ kind: "xsd" as const, fileName, size: schema.content.length, sha256: sha(schema.content) }, ...job.files];

  const after = {
    name,
    format: format ?? null,
    fieldCount,
    mandatoryCount,
    fields: merged.fields,
    constraints: merged.constraints,
    content: schema.content,
  };

  // PEER REVIEW: the in-memory `job` (and the shared `jobs` map) must not be mutated until
  // the database write below has actually committed. withTenant() rolls its own queries back
  // on failure, but a job object overwritten beforehand would stay overwritten regardless --
  // every subsequent read in this process (getImportJob/designerTypeFull, which read `jobs`,
  // never the database) would then silently serve the new, unsaved content as if Save had
  // succeeded, desynced from the database and from a future hydrateImportJobs() on restart.
  if (pool) {
    const scope = (job.tenantId || tenantId) as string;
    await withTenant(pool, scope, async (client) => {
      const etag = etagFrom(`${job.id}:${fieldCount}:${Date.now()}`);
      await client.query(
        `UPDATE catalog_import_jobs SET name = $2, field_count = $3, findings = $4::jsonb, fields = $5::jsonb, files = $6::jsonb, constraints = $7::jsonb, rules = $8::jsonb, etag = $9, format = $10 WHERE id = $1`,
        [job.id, name, fieldCount, JSON.stringify(merged.findings), JSON.stringify(merged.fields), JSON.stringify(nextFiles), JSON.stringify(merged.constraints), JSON.stringify(merged.rules), etag, format ?? null]
      );
      // Keeps catalog_sources' stored content in step with catalog_import_jobs: without this,
      // restructureStoredJob() would re-derive this scheme's fields from the STALE pre-edit
      // XSD/JSON content the next time the process restarts and rehydrates from the database,
      // silently reverting the very edit this function just made.
      await client.query(
        `INSERT INTO catalog_sources (id, tenant_id, file_name, format, msg_type_code, field_count, checksum_sha256, source_excerpt, job_id, kind, content_text, size_bytes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (id) DO UPDATE SET content_text = EXCLUDED.content_text, checksum_sha256 = EXCLUDED.checksum_sha256, file_name = EXCLUDED.file_name, field_count = EXCLUDED.field_count, size_bytes = EXCLUDED.size_bytes`,
        [`${job.id}_xsd`, scope, fileName, "xsd", job.code, fieldCount, sha(schema.content), (schema.content || "").slice(0, 400), job.id, "xsd", schema.content, schema.content.length]
      );
      // PEER REVIEW: an ON CONFLICT upsert keyed by `${job.id}_c${index}` (persistImportJob()'s
      // own pattern) leaves stale rows behind when the edited content has FEWER constraints
      // than before -- deleting every existing row for this job first, then inserting the
      // current list fresh, is the same clear-then-rewrite deleteImportedScheme() already uses
      // for this exact table on delete, just applied here on update instead.
      await client.query(`DELETE FROM catalog_constraints WHERE id LIKE $1`, [`${job.id}_%`]);
      for (const [index, constraint] of merged.constraints.entries()) {
        await client.query(
          `INSERT INTO catalog_constraints (id, tenant_id, msg_type_code, code, body) VALUES ($1,$2,$3,$4,$5)`,
          [`${job.id}_c${index}`, scope, job.code, constraint.split(/\s+/)[0] || `C${index + 1}`, constraint]
        );
      }
      await auditedUpdate(client, {
        tenantId: scope,
        actorUserId: actorUserId ?? null,
        action: "catalog.scheme.update",
        resourceType: "scheme",
        resourceId: id,
        before,
        after,
      });
    });
  }

  // Only now, after a successful commit (or immediately when there is no pool at all -- the
  // in-memory-only unit-test path, with nothing to roll back), apply the change in memory.
  job.name = name;
  job.format = format;
  job.fields = merged.fields;
  job.rules = merged.rules;
  job.constraints = merged.constraints;
  job.findings = merged.findings;
  job.fieldCount = fieldCount;
  job.mandatoryCount = mandatoryCount;
  job.blobs.xsd = schema.content;
  job.files = nextFiles;
  // buildDesignerType()/designerTypeFull() cache on job id + a content-derived key; without
  // this, the detail view and field views would keep serving the pre-edit row from cache
  // until something else happened to invalidate it.
  fullRowCache.delete(id);
  jobs.set(id, job);
  return { data: { id, code: job.code, name: job.name, fieldCount: job.fieldCount, mandatoryCount: job.mandatoryCount, format: job.format ?? null, updated: true } };
}

export function resetImportJobsForTests() {
  jobs.clear();
}

/** tenantId omitted (rather than "" or null) means "every tenant" — used by tests and by
 * per-ID lookups that apply their own tenant check separately (see getImportJob callers).
 * A real list-everything request from the console always passes the caller's tenantId. */
export function listImportJobs(tenantId?: string) {
  const all = [...jobs.values()];
  const scoped = tenantId ? all.filter((job) => job.tenantId === tenantId) : all;
  return scoped.map(({ blobs: _blobs, ...job }) => job);
}

export function getImportJob(id: string) {
  return jobs.get(id);
}

/** getImportJob() for a request that names one scheme (KAN-2593). The in-memory `jobs` map is
 *  only a cache of catalog_import_jobs: it starts empty after a restart and is empty in any
 *  process that did not do the upload, so a bare lookup answered 404 for a scheme that is
 *  stored (its own link, its tree, its file download) until some list route had run
 *  hydrateImportJobs(). Hydrates once on a miss and looks again; a genuinely unknown id still
 *  comes back undefined. The caller applies its own tenant check, as with getImportJob(). */
export async function loadImportJob(pool: pg.Pool | null | undefined, tenantId: string | undefined, id: string) {
  const cached = jobs.get(id);
  if (cached) return cached;
  await hydrateImportJobs(pool, tenantId);
  return jobs.get(id);
}

/** The scheme a tenant stored under `code` (KAN-2591), newest version first: what a run, the
 *  data feeder or a test execution resolves when the code is not a hand-built message type.
 *  Only the tenant's own schemes count (a no-tenant legacy row or another tenant's is not
 *  visible, the same scope listImportJobs() applies), and a failed import never does. */
export function findStoredImportJobByCode(tenantId: string, code: string) {
  let found: (ImportJob & { blobs: Record<string, string> }) | undefined;
  for (const job of jobs.values()) {
    if (job.tenantId !== tenantId || job.code !== code || job.status === "failed") continue;
    if (!found || (job.schemaVersion || 1) >= (found.schemaVersion || 1)) found = job;
  }
  return found;
}

/** findStoredImportJobByCode() that loads the tenant's stored schemes from the database once
 *  when this process has not seen the code yet (restart, or an upload made by another process). */
export async function loadStoredImportJobByCode(pool: pg.Pool | null | undefined, tenantId: string, code: string) {
  const cached = findStoredImportJobByCode(tenantId, code);
  if (cached) return cached;
  await hydrateImportJobs(pool, tenantId);
  return findStoredImportJobByCode(tenantId, code);
}

export function downloadImportFile(idOrPool: string | pg.Pool | null | undefined, idOrKind?: string, maybeKind?: string) {
  const id = typeof idOrPool === "string" ? idOrPool : String(idOrKind || "");
  const kind = typeof idOrPool === "string" ? String(idOrKind || "") : String(maybeKind || "");
  const job = jobs.get(id);
  if (!job || !job.blobs[kind]) return null;
  const meta = job.files.find((file) => file.kind === kind);
  return { fileName: meta?.fileName || `${job.code}.${kind}`, content: job.blobs[kind] };
}

export function groupFromXpath(xpath: string) {
  const path = String(xpath || "").toLowerCase();
  if (!path) return "";
  if (path.includes("grphdr") || /\/msgid\b/.test(path) || path.includes("credttm") || path.includes("nboftxs") || path.includes("ctrlsum")) return "Group header";
  if (path.includes("pmtinf") && !path.includes("pmttpinf")) return "Payment information";
  if (path.includes("pmtid") || path.includes("endid") || path.includes("uetr") || path.includes("instrid")) return "Payment identification";
  if (path.includes("pmttpinf") || path.includes("svclvl") || path.includes("lclinstrm") || path.includes("ctgypurp")) return "Payment type";
  if (path.includes("dbtr")) return "Debtor";
  if (path.includes("cdtr")) return "Creditor";
  if (path.includes("instdamt") || path.includes("intrbksttlmamt") || path.includes("ttlintrbksttlmamt") || path.includes("sttlm")) return "Amount";
  if (path.includes("agt")) return "Agents";
  if (path.includes("rmtinf") || path.includes("rgltry") || path.includes("purp")) return "Regulatory & remittance";
  if (path.includes("splmtry")) return "Supplementary data";
  return "";
}

function elementNamesFor(fields: Array<{ id: string; label: string; xpath: string }>): Record<string, string> {
  const names: Record<string, string> = {};
  for (const field of fields) {
    for (const seg of String(field.xpath || "").split("/")) {
      const tag = seg.replace(/\[[^\]]*\]/g, "");
      if (tag && !(tag in names)) names[tag] = businessName(tag);
    }
  }
  return names;
}

/** The schema file's format, inferred from its file extension -- ImportJob.files labels
 *  every non-markdown file "xsd" regardless of actual format (a historical internal
 *  grouping, not a format flag), so format has to come from the file name instead. */
export function schemaFileFormat(job: ImportJob): "xml" | "json" | "flat" | "unknown" {
  const schemaFile = job.files.find((file) => file.kind === "xsd");
  if (!schemaFile) return "unknown";
  if (/\.json$/i.test(schemaFile.fileName)) return "json";
  if (/\.(xsd|xml)$/i.test(schemaFile.fileName)) return "xml";
  if (/\.(csv|tsv|dat|flat)$/i.test(schemaFile.fileName)) return "flat";
  return "unknown";
}

/** List row for a scheme: identity, family and counts only. No source parsing and no
 *  field list, so Create message definition / Scheme definitions list instantly.
 *  isLatestVersion is computed against `siblings` (every job sharing this job's
 *  schemaFamilyId, from the caller's already-scoped list) rather than the full `jobs` Map,
 *  so it never leaks whether another tenant has a newer version of a family it does not own. */
function designerTypeSummary(job: ImportJob, siblings: ImportJob[] = [job]) {
  const short = job.code.split(".").slice(0, 2).join(".") || job.code;
  const highestInFamily = siblings.filter((row) => row.schemaFamilyId === job.schemaFamilyId).reduce((max, row) => Math.max(max, row.schemaVersion || 1), 0);
  return {
    id: job.id,
    code: job.code,
    family: job.family || "custom",
    key: short,
    name: job.code,
    desc: job.name,
    ready: job.fieldCount > 0,
    // job.format is the accurate, content-based value persisted at import time
    // (normalizeDeclaredFormat/inferSchemeFormat); schemaFileFormat()'s extension-only
    // heuristic is the fallback for a job created before that field existed (null) rather
    // than a second, competing source of truth.
    format: job.format ?? schemaFileFormat(job),
    via: job.via ?? null,
    fieldCount: job.fieldCount,
    mandatoryCount: job.mandatoryCount,
    files: job.files,
    schemaFamilyId: job.schemaFamilyId,
    schemaVersion: job.schemaVersion,
    isLatestVersion: job.schemaVersion >= highestInFamily,
  };
}

export function designerTypeSummaries(tenantId?: string, familyId?: string) {
  const scoped = listImportJobs(tenantId);
  const rows = familyId ? scoped.filter((job) => job.schemaFamilyId === familyId) : scoped;
  return rows.map((job) => designerTypeSummary(job, scoped)).sort((a, b) => (a.schemaFamilyId === b.schemaFamilyId ? b.schemaVersion - a.schemaVersion : 0));
}

// Full rows re-parse the kept source, which is the slow part: cache per job, keyed on what
// would change the result (the stored fields, rules, constraints and source).
const fullRowCache = new Map<string, { key: string; row: ReturnType<typeof buildDesignerType> }>();

function buildDesignerType(job: ImportJob) {
  const source = getImportJob(job.id)?.blobs?.xsd;
  const parsedSource = source && /<(?:xs|xsd):schema\b/.test(source) ? parseIsoSource({ fileName: "schema.xsd", content: source }) : null;
  return {
    ...designerTypeSummary(job),
    constraints: job.constraints,
    rules: job.rules,
    // Business name for every element on a field path, incl. groups that are not fields
    // themselves (RltdRef -> "Related Reference"), for the tree / diagram views.
    elementNames: elementNamesFor(job.fields),
    // The groups of the message and how often each may appear (CdtTrfTxInf [1..n]), on
    // the same path form as the fields, so Create message definition can repeat a group.
    groups: (parsedSource?.groups || []).map((group) => ({
      name: group.name,
      path: group.xpath.replace(/^\/Document\//, "").replace(/^\//, ""),
      mandatory: group.mandatory,
      occurs: group.occurs.startsWith("[") ? group.occurs : `[${group.occurs}]`,
    })),
    fields: (() => {
        const lowerConstraints = (job.constraints || []).map((row) => ({ row, lower: row.toLowerCase() }));
        const ruleByName = new Map((job.rules || []).map((row) => [String(row.name).toLowerCase(), row]));
        const sourceFields = parsedSource ? parsedSource.fields : [];
        // Maps, not find(): an uncapped ISO message has thousands of fields.
        const byXpath = new Map(sourceFields.map((f) => [f.xpath, f] as const));
        const byId = new Map<string, (typeof sourceFields)[number] | null>();
        for (const f of sourceFields) byId.set(f.id, byId.has(f.id) ? null : f);
        return job.fields.map((storedField) => {
          const schemaField = byXpath.get(storedField.xpath) || byId.get(storedField.id) || undefined;
          const field = { ...storedField, ...schemaField };
          const fieldId = String(field.id).toLowerCase();
          const fieldLabel = String(field.label).toLowerCase();
          const related = lowerConstraints.filter(({ lower }) => lower.includes(fieldId) || lower.includes(fieldLabel)).map(({ row }) => row);
          const rule = ruleByName.get(fieldId);
          const occurs = field.occurs.startsWith("[") ? field.occurs : `[${field.occurs}]`;
          const label = fieldBusinessLabel(field);
          return {
            ...field,
            id: field.id,
            label,
            group: groupFromXpath(field.xpath) || undefined,
            xpath: field.xpath.replace(/^\/Document\//, ""),
            mandatory: Boolean(field.required),
            occurs,
            type: field.type,
            desc: related[0] || label,
            constraints: related,
            rule: rule || null,
          };
        });

    })(),
  };
}

function designerTypeFull(job: ImportJob) {
  const source = getImportJob(job.id)?.blobs?.xsd || "";
  const key = [job.fields.length, JSON.stringify(job.rules || []).length, (job.constraints || []).length, source.length, sha(source)].join(":");
  const hit = fullRowCache.get(job.id);
  if (hit && hit.key === key) return hit.row;
  const row = buildDesignerType(job);
  fullRowCache.set(job.id, { key, row });
  return row;
}

export function designerTypes(tenantId?: string) {
  return listImportJobs(tenantId).map(designerTypeFull);
}

/** One scheme with its fields, rules and constraints (the next step after choosing it). */
export function designerTypeDetail(tenantId: string | undefined, id: string) {
  const job = listImportJobs(tenantId).find((row) => row.id === id);
  return job ? designerTypeFull(job) : null;
}

/** One tenant's imported schemes by family. Unscoped, this listed every tenant's job ids,
 *  names and files, which /uploads/:id/files/:kind then served to anyone signed in. */
export function familyReference(tenantId: string) {
  const grouped = new Map<string, ImportJob[]>();
  for (const job of listImportJobs(tenantId)) {
    const list = grouped.get(job.family) || [];
    list.push(job);
    grouped.set(job.family, list);
  }
  return [...grouped.entries()].map(([family, messages]) => ({
    family,
    messageCount: messages.length,
    fieldCount: messages.reduce((sum, job) => sum + job.fieldCount, 0),
    messages: messages.map((job) => ({
      id: job.id,
      code: job.code,
      name: job.name,
      fieldCount: job.fieldCount,
      mandatoryCount: job.mandatoryCount,
      files: job.files,
    })),
  }));
}
