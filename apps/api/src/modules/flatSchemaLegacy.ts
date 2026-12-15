/**
 * A "sand-bench-flat-schema" document comes in two shapes:
 *
 *  - Current (schemaConverter.ts's flat target): {kind, version:1, name, mode:'fixed'|'csv',
 *    delimiter, hasHeader, recordSeparator, fields:[{path,name,type,required,width,...}],
 *    schema: <the full portable JSON Schema this was converted from>}.
 *  - Legacy (schemaBuilder.ts's generateFlat(), still live on POST /api/v1/catalog/schemas/
 *    build): {kind, style:'fixed'|'csv'|'delimited', delimiter, recordSeparator, hasHeader,
 *    name, fields:[{name,type,required,length}]} -- no version, no mode, no embedded schema,
 *    and each field's width is called "length".
 *
 * Three call sites each need to read a flat envelope without knowing which shape produced
 * it: isoImport.ts's parseJsonSchema (registering it into the catalogue), schemaConverter.
 * ts's fromFlat (loading it back for editing), and create-schema.js's loadSource (the
 * wizard's own "load an editable copy" step, a duplicate of this normalization in plain JS
 * since the frontend cannot import this module -- keep the two in sync by hand if this
 * file's shape changes). Each previously read doc.mode/field.width directly and silently
 * misbehaved on a legacy file (mode undefined, width undefined) in three different, slightly
 * different ways as each was found and patched one at a time. This is the single place that
 * tells the two shapes apart, so there is only one place left to get it right.
 */
type NormalizedFlatField = {
  name: string;
  type: string;
  /** Passed through as given, not coerced: a caller that needs strict "must be boolean or
   * absent" input validation (schemaConverter.ts's fromFlat) still can; this normalizer only
   * finds the field under its right name, it does not validate its type. */
  required: unknown;
  /** Always present when the source gave a width under any of its names (width/maxLength/length). */
  width: number | undefined;
  example?: unknown;
  [facet: string]: unknown;
};

export type NormalizedFlatEnvelope = {
  mode: "fixed" | "csv";
  name: string;
  hasHeader: boolean;
  recordSeparator: "lf" | "crlf" | "none";
  delimiter: string;
  /** Only the current shape embeds this; a legacy envelope has no portable schema of its own. */
  schema?: Record<string, unknown>;
  fields: NormalizedFlatField[];
};

export function isFlatEnvelope(doc: unknown): doc is Record<string, unknown> {
  return !!doc && typeof doc === "object" && (doc as Record<string, unknown>).kind === "sand-bench-flat-schema";
}

export function normalizeFlatEnvelope(doc: Record<string, unknown>): NormalizedFlatEnvelope {
  const legacy = doc.version === undefined && typeof doc.style === "string" && doc.mode === undefined;
  const styleOrMode = legacy ? doc.style : doc.mode;
  const mode: "fixed" | "csv" = styleOrMode === "fixed" ? "fixed" : "csv";
  const rawFields = Array.isArray(doc.fields) ? (doc.fields as Record<string, unknown>[]) : [];
  const fields: NormalizedFlatField[] = rawFields.map((f) => {
    const { name, required, width, maxLength, length, example, type, ...rest } = f;
    return {
      name: String(name ?? ""),
      type: typeof type === "string" && type ? type : "string",
      required,
      width: (width ?? maxLength ?? length) as number | undefined,
      ...(example === undefined ? {} : { example }),
      ...rest,
    };
  });
  return {
    mode,
    name: typeof doc.name === "string" && doc.name ? doc.name : "Record",
    hasHeader: typeof doc.hasHeader === "boolean" ? doc.hasHeader : mode === "csv",
    recordSeparator: (["lf", "crlf", "none"].includes(doc.recordSeparator as string) ? doc.recordSeparator : mode === "fixed" ? "none" : "lf") as "lf" | "crlf" | "none",
    delimiter: typeof doc.delimiter === "string" && doc.delimiter ? doc.delimiter : ",",
    ...(doc.schema && typeof doc.schema === "object" ? { schema: doc.schema as Record<string, unknown> } : {}),
    fields,
  };
}
