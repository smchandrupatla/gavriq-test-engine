import type pg from "pg";
import { errors } from "../kernel/errors.ts";
import { etagFrom, prefixedId } from "../kernel/ids.ts";
import { withTenant } from "../db/pool.ts";
import { auditedCreate, auditedDelete, auditedUpdate } from "./auditedUpdate.ts";
import { parseSchema, type ParseResult } from "./schemaParser.ts";
import { validateFieldRule, type FieldRule } from "./fieldRules.ts";
import { generateBatch } from "./generator.ts";
import type { FieldConstraints } from "./valueGenerator.ts";
import { loadStoredImportJobByCode } from "./isoImport.ts";

export type CatalogFieldSeed = {
  id: string;
  label: string;
  xpath: string;
  type: string;
  required: boolean;
  group?: string;
  occurs?: string;
  description?: string;
};

export type CatalogTypeSeed = {
  code: string;
  name: string;
  family: string;
  version: string;
  format: string;
  catalog: "iso20022";
  fields: CatalogFieldSeed[];
};

const FAMILIES = [
  { code: "pain", label: "Payments Initiation", description: "Customer payment initiation messages", sort_order: 1 },
  { code: "pacs", label: "Payments Clearing and Settlement", description: "FI to FI credit transfers", sort_order: 2 },
  { code: "camt", label: "Cash Management", description: "Statements and cash reporting", sort_order: 3 },
  { code: "custom", label: "Custom", description: "Tenant-imported or designed types", sort_order: 9 },
];

export const ISO_CATALOG: CatalogTypeSeed[] = [
  {
    code: "pain.001.001.09",
    name: "Customer Credit Transfer Initiation",
    family: "pain",
    version: "09",
    format: "xml",
    catalog: "iso20022",
    fields: [
      { id: "msgId", label: "Message ID", xpath: "/Document/CstmrCdtTrfInitn/GrpHdr/MsgId", type: "text", required: true },
      { id: "creDtTm", label: "Creation date/time", xpath: "/Document/CstmrCdtTrfInitn/GrpHdr/CreDtTm", type: "datetime", required: true },
      { id: "nbOfTxs", label: "Number of transactions", xpath: "/Document/CstmrCdtTrfInitn/GrpHdr/NbOfTxs", type: "number", required: true },
      { id: "ctrlSum", label: "Control sum", xpath: "/Document/CstmrCdtTrfInitn/GrpHdr/CtrlSum", type: "amount", required: true },
      { id: "dbtrNm", label: "Debtor name", xpath: "/Document/CstmrCdtTrfInitn/PmtInf/Dbtr/Nm", type: "name", required: true },
      { id: "dbtrCtry", label: "Debtor country", xpath: "/Document/CstmrCdtTrfInitn/PmtInf/Dbtr/PstlAdr/Ctry", type: "country", required: true },
      { id: "dbtrIban", label: "Debtor IBAN", xpath: "/Document/CstmrCdtTrfInitn/PmtInf/DbtrAcct/Id/IBAN", type: "iban", required: true },
      { id: "cdtrNm", label: "Creditor name", xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/Nm", type: "name", required: true },
      { id: "cdtrCtry", label: "Creditor country", xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/PstlAdr/Ctry", type: "country", required: true },
      { id: "cdtrIban", label: "Creditor IBAN", xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/CdtrAcct/Id/IBAN", type: "iban", required: true },
      { id: "instdAmt", label: "Instructed amount", xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Amt/InstdAmt", type: "amount", required: true },
      { id: "ccy", label: "Currency", xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Amt/InstdAmt/@Ccy", type: "currency", required: true },
      { id: "bic", label: "Creditor agent BIC", xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/CdtrAgt/FinInstnId/BICFI", type: "bic", required: false },
      { id: "purp", label: "Purpose code", xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Purp/Cd", type: "text", required: false },
    ],
  },
  {
    code: "pain.002.001.10",
    name: "Customer Payment Status Report",
    family: "pain",
    version: "10",
    format: "xml",
    catalog: "iso20022",
    fields: [
      { id: "msgId", label: "Message ID", xpath: "/Document/CstmrPmtStsRpt/GrpHdr/MsgId", type: "text", required: true, group: "Group header" },
      { id: "creDtTm", label: "Creation date/time", xpath: "/Document/CstmrPmtStsRpt/GrpHdr/CreDtTm", type: "datetime", required: true, group: "Group header" },
      { id: "initgPtyNm", label: "Initiating party name", xpath: "/Document/CstmrPmtStsRpt/GrpHdr/InitgPty/Nm", type: "name", required: true, group: "Group header" },
      { id: "orgnlMsgId", label: "Original message ID", xpath: "/Document/CstmrPmtStsRpt/OrgnlGrpInfAndSts/OrgnlMsgId", type: "text", required: true, group: "Original group info" },
      { id: "orgnlMsgNmId", label: "Original message name ID", xpath: "/Document/CstmrPmtStsRpt/OrgnlGrpInfAndSts/OrgnlMsgNmId", type: "text", required: true, group: "Original group info" },
      { id: "grpSts", label: "Group status", xpath: "/Document/CstmrPmtStsRpt/OrgnlGrpInfAndSts/GrpSts", type: "text", required: false, group: "Original group info" },
      { id: "orgnlPmtInfId", label: "Original payment info ID", xpath: "/Document/CstmrPmtStsRpt/OrgnlPmtInfAndSts/OrgnlPmtInfId", type: "text", required: true, group: "Payment" },
      { id: "txSts", label: "Transaction status", xpath: "/Document/CstmrPmtStsRpt/OrgnlPmtInfAndSts/TxInfAndSts/TxSts", type: "text", required: false, group: "Payment" },
      { id: "acctSvcrRef", label: "Account servicer reference", xpath: "/Document/CstmrPmtStsRpt/OrgnlPmtInfAndSts/TxInfAndSts/AcctSvcrRef", type: "text", required: false, group: "Payment" },
    ],
  },
  {
    code: "pacs.008.001.08",
    name: "FI to FI Customer Credit Transfer",
    family: "pacs",
    version: "08",
    format: "xml",
    catalog: "iso20022",
    fields: [
      { id: "msgId", label: "Message ID", xpath: "/Document/FIToFICstmrCdtTrf/GrpHdr/MsgId", type: "text", required: true },
      { id: "creDtTm", label: "Creation date/time", xpath: "/Document/FIToFICstmrCdtTrf/GrpHdr/CreDtTm", type: "datetime", required: true },
      { id: "instdAmt", label: "Instructed amount", xpath: "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/IntrBkSttlmAmt", type: "amount", required: true },
      { id: "ccy", label: "Currency", xpath: "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/IntrBkSttlmAmt/@Ccy", type: "currency", required: true },
      { id: "dbtrCtry", label: "Debtor country", xpath: "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/Dbtr/PstlAdr/Ctry", type: "country", required: true },
      { id: "cdtrCtry", label: "Creditor country", xpath: "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/Cdtr/PstlAdr/Ctry", type: "country", required: true },
      { id: "dbtrIban", label: "Debtor IBAN", xpath: "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/DbtrAcct/Id/IBAN", type: "iban", required: true },
      { id: "cdtrIban", label: "Creditor IBAN", xpath: "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/CdtrAcct/Id/IBAN", type: "iban", required: true },
      { id: "uetr", label: "UETR", xpath: "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/PmtId/UETR", type: "text", required: true },
    ],
  },
  {
    code: "camt.053.001.08",
    name: "Bank to Customer Statement",
    family: "camt",
    version: "08",
    format: "xml",
    catalog: "iso20022",
    fields: [
      { id: "msgId", label: "Message ID", xpath: "/Document/BkToCstmrStmt/GrpHdr/MsgId", type: "text", required: true },
      { id: "creDtTm", label: "Creation date/time", xpath: "/Document/BkToCstmrStmt/GrpHdr/CreDtTm", type: "datetime", required: true },
      { id: "acctIban", label: "Account IBAN", xpath: "/Document/BkToCstmrStmt/Stmt/Acct/Id/IBAN", type: "iban", required: true },
      { id: "ctry", label: "Account country", xpath: "/Document/BkToCstmrStmt/Stmt/Acct/Ownr/PstlAdr/Ctry", type: "country", required: true },
      { id: "ccy", label: "Account currency", xpath: "/Document/BkToCstmrStmt/Stmt/Acct/Ccy", type: "currency", required: true },
      { id: "opngBal", label: "Opening balance", xpath: "/Document/BkToCstmrStmt/Stmt/Bal[Tp=OPBD]/Amt", type: "amount", required: true },
      { id: "clsgBal", label: "Closing balance", xpath: "/Document/BkToCstmrStmt/Stmt/Bal[Tp=CLBD]/Amt", type: "amount", required: true },
    ],
  },
];

/** Seeds system message families, types, and fields in one transaction, discarding the client if ROLLBACK fails. */
export async function seedCatalogue(adminPool: pg.Pool) {
  const client = await adminPool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    for (const family of FAMILIES) {
      await client.query(
        `INSERT INTO message_families (code, label, description, sort_order)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label`,
        [family.code, family.label, family.description, family.sort_order]
      );
    }
    for (const type of ISO_CATALOG) {
      const id = `mty_sys_${type.code.replaceAll(".", "_")}`;
      const etag = etagFrom(`${type.code}:${type.version}`);
      await client.query(
        `INSERT INTO message_types (
           id, tenant_id, code, name, family_code, version, format, catalog, is_ready, field_count, etag, status
         ) VALUES ($1,NULL,$2,$3,$4,$5,$6,$7,TRUE,$8,$9,'active')
         ON CONFLICT (id) DO UPDATE SET field_count = EXCLUDED.field_count, etag = EXCLUDED.etag`,
        [id, type.code, type.name, type.family, type.version, type.format, type.catalog, type.fields.length, etag]
      );
      for (const [index, field] of type.fields.entries()) {
        await client.query(
          `INSERT INTO message_fields (
             id, tenant_id, message_type_id, field_key, label, xpath, mandatory, occurs, data_type, sort_order
           ) VALUES ($1,NULL,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (message_type_id, field_key) DO UPDATE SET label = EXCLUDED.label, data_type = EXCLUDED.data_type`,
          [
            `fld_sys_${type.code.replaceAll(".", "_")}_${field.id}`,
            id,
            field.id,
            field.label,
            field.xpath,
            field.required,
            field.required ? "1" : "0..1",
            field.type,
            index,
          ]
        );
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {
      discard = true;
    });
    throw error;
  } finally {
    if (discard) client.release(true);
    else client.release();
  }
}

export async function listFamilies(pool: pg.Pool, tenantId: string) {
  return withTenant(pool, tenantId, async (client) => {
    const result = await client.query(`SELECT * FROM message_families ORDER BY sort_order`);
    return result.rows;
  });
}

export async function listMessageTypes(pool: pg.Pool, tenantId: string, family?: string) {
  return withTenant(pool, tenantId, async (client) => {
    const result = family
      ? await client.query(
          `SELECT * FROM message_types
           WHERE deleted_at IS NULL AND family_code = $1
           ORDER BY catalog, code`,
          [family]
        )
      : await client.query(`SELECT * FROM message_types WHERE deleted_at IS NULL ORDER BY catalog, code`);
    return result.rows;
  });
}

export async function getMessageType(pool: pg.Pool, tenantId: string, code: string) {
  return withTenant(pool, tenantId, async (client) => {
    const type = await client.query(`SELECT * FROM message_types WHERE code = $1 AND deleted_at IS NULL`, [code]);
    if (!type.rowCount) throw errors.notFound("Message type not found");
    const fields = await client.query(
      `SELECT field_key AS id, label, group_name AS "group", xpath, mandatory AS required, occurs, data_type AS type, description, sort_order, constraints
       FROM message_fields WHERE message_type_id = $1 ORDER BY sort_order`,
      [type.rows[0].id]
    );
    return { ...type.rows[0], fields: fields.rows };
  });
}

export type RunnableField = { fieldKey: string; dataType: string; mandatory: boolean; constraints?: FieldConstraints };

/**
 * Resolves the field list a message type can be generated/validated against.
 * Checks the tenant's DB catalogue (message_types/message_fields) first (hand-built
 * types), then the small built-in ISO_CATALOG seed, then the tenant's schemes stored
 * through Import schema (KAN-2591: those live in catalog_import_jobs, not message_types,
 * so a scheme the pickers offer by code used to answer "Message type not found" when
 * run). Returns null (not a throw) when the code is unknown anywhere, so
 * callers running a batch of test cases can skip/report one bad case instead
 * of aborting the whole run.
 */
export async function resolveRunnableFields(
  pool: pg.Pool,
  tenantId: string,
  code: string
): Promise<RunnableField[] | null> {
  try {
    const type = await getMessageType(pool, tenantId, code);
    return type.fields.map((field: { field_key?: string; id?: string; data_type?: string; type?: string; mandatory?: boolean; required?: boolean; constraints?: FieldConstraints | null }) => ({
      fieldKey: field.field_key || field.id || "",
      dataType: field.data_type || field.type || "string",
      mandatory: field.mandatory ?? field.required ?? false,
      ...(field.constraints ? { constraints: field.constraints } : {}),
    }));
  } catch {
    const seed = ISO_CATALOG.find((row) => row.code === code);
    if (seed) return seed.fields.map((field) => ({ fieldKey: field.id, dataType: field.type, mandatory: field.required }));
    const scheme = await loadStoredImportJobByCode(pool, tenantId, code);
    if (!scheme) return null;
    return scheme.fields.map((field) => ({
      fieldKey: field.id,
      dataType: field.type || "text",
      mandatory: field.required === true,
      ...(field.valueConstraints && Object.keys(field.valueConstraints).length ? { constraints: field.valueConstraints as FieldConstraints } : {}),
    }));
  }
}

// DEF-01511: message_types.family_code has an FK to message_families(code); an unregistered code
// used to reach the INSERT and surface as a 500. Check first and answer a clean validation error.
async function assertFamilyRegistered(client: pg.PoolClient, familyCode: unknown) {
  if (typeof familyCode !== "string" || !familyCode.trim()) {
    throw errors.validation("familyCode must be a non-empty string", { familyCode: "invalid" });
  }
  const found = await client.query(`SELECT 1 FROM message_families WHERE code = $1`, [familyCode]);
  if (!found.rowCount) {
    throw errors.validation(`familyCode '${familyCode}' is not a registered message family`, { familyCode: "unknown" });
  }
}

export async function createCustomMessageType(
  pool: pg.Pool,
  input: {
    tenantId: string;
    actorUserId: string;
    code: string;
    name: string;
    familyCode?: string;
    version?: string;
    format?: string;
    fields: Array<{ id: string; label?: string; type?: string; required?: boolean; xpath?: string; occurs?: string; constraints?: FieldConstraints }>;
  }
) {
  if (!input.code || !input.name) throw errors.validation("code and name are required");
  if (!Array.isArray(input.fields) || !input.fields.length) throw errors.validation("at least one field is required");
  // DEF-01509: validate every field before any INSERT. message_fields.field_key is NOT NULL, so a
  // field without an `id` (e.g. XSD-style name/path keys) used to surface as an unhandled 500.
  input.fields.forEach((field, index) => {
    if (!field || typeof field !== "object" || typeof field.id !== "string" || !field.id.trim()) {
      throw errors.validation(`fields[${index}].id is required (a non-empty field id)`, { [`fields[${index}].id`]: "required" });
    }
  });
  return withTenant(pool, input.tenantId, async (client) => {
    const existing = await client.query(
      `SELECT id, tenant_id FROM message_types WHERE lower(code) = lower($1) AND deleted_at IS NULL`,
      [input.code]
    );
    if (existing.rowCount) throw errors.conflict("Message type code already exists");
    // The default family ("custom") is seeded by seedCatalogue(); only a caller-supplied code needs the lookup.
    if (input.familyCode && input.familyCode !== "custom") await assertFamilyRegistered(client, input.familyCode);
    const id = prefixedId("mty");
    const etag = etagFrom(`${input.code}:1`);
    await client.query(
      `INSERT INTO message_types (
         id, tenant_id, code, name, family_code, version, format, catalog, is_ready, field_count, etag, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'custom',TRUE,$8,$9,'active')`,
      [
        id,
        input.tenantId,
        input.code,
        input.name,
        input.familyCode || "custom",
        input.version || "1",
        input.format || "json",
        input.fields.length,
        etag,
      ]
    );
    for (const [index, field] of input.fields.entries()) {
      await client.query(
        `INSERT INTO message_fields (
           id, tenant_id, message_type_id, field_key, label, xpath, mandatory, occurs, data_type, sort_order, constraints
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          prefixedId("fld"),
          input.tenantId,
          id,
          field.id,
          field.label || field.id,
          field.xpath || `/${field.id}`,
          field.required === true,
          field.occurs || (field.required ? "1" : "0..1"),
          field.type || "text",
          index,
          field.constraints && Object.keys(field.constraints).length ? JSON.stringify(field.constraints) : null,
        ]
      );
    }
    const fields = await client.query(
      `SELECT field_key AS id, label, xpath, mandatory AS required, occurs, data_type AS type, sort_order, constraints
       FROM message_fields WHERE message_type_id = $1 ORDER BY sort_order`,
      [id]
    );
    const created = { id, tenant_id: input.tenantId, code: input.code, name: input.name, family_code: input.familyCode || "custom", version: input.version || "1", etag, fields: fields.rows };
    await auditedCreate(client, {
      tenantId: input.tenantId,
      actorUserId: input.actorUserId,
      action: "message-type.create",
      resourceType: "message_type",
      resourceId: id,
      row: created,
    });
    return created;
  });
}

export async function updateMessageType(
  pool: pg.Pool,
  input: {
    tenantId: string;
    actorUserId: string;
    code: string;
    ifMatch: string;
    patch: { name?: string; familyCode?: string; version?: string };
  }
) {
  return withTenant(pool, input.tenantId, async (client) => {
    const current = await client.query(`SELECT * FROM message_types WHERE code = $1 AND deleted_at IS NULL`, [input.code]);
    if (!current.rowCount) throw errors.notFound("Message type not found");
    if (current.rows[0].etag !== input.ifMatch) throw errors.precondition();
    if (input.patch.familyCode !== undefined && input.patch.familyCode !== null) {
      await assertFamilyRegistered(client, input.patch.familyCode);
    }
    const nextEtag = etagFrom(`${input.code}:${Date.now()}`);
    await client.query(
      `UPDATE message_types
       SET name = COALESCE($1, name), family_code = COALESCE($2, family_code), version = COALESCE($3, version), etag = $4, updated_at = now()
       WHERE id = $5`,
      [input.patch.name, input.patch.familyCode, input.patch.version, nextEtag, current.rows[0].id]
    );
    const updated = await client.query(`SELECT * FROM message_types WHERE id = $1`, [current.rows[0].id]);
    await auditedUpdate(client, {
      tenantId: input.tenantId,
      actorUserId: input.actorUserId,
      action: "message-type.update",
      resourceType: "message_type",
      resourceId: current.rows[0].id,
      before: current.rows[0],
      after: updated.rows[0],
    });
    return updated.rows[0];
  });
}

export async function deleteMessageType(pool: pg.Pool, tenantId: string, code: string, actorUserId: string) {
  return withTenant(pool, tenantId, async (client) => {
    const current = await client.query(`SELECT * FROM message_types WHERE code = $1 AND deleted_at IS NULL`, [code]);
    if (!current.rowCount) throw errors.notFound("Message type not found");
    if (!current.rows[0].tenant_id) throw errors.forbidden("System ISO catalogue types cannot be deleted");
    await client.query(`UPDATE message_types SET deleted_at = now(), status = 'archived' WHERE id = $1`, [current.rows[0].id]);
    await auditedDelete(client, {
      tenantId,
      actorUserId,
      action: "message-type.delete",
      resourceType: "message_type",
      resourceId: current.rows[0].id,
      row: current.rows[0],
    });
    return { deleted: true };
  });
}

export function parseUploadedSchema(body: { fileName?: string; content?: string }): ParseResult {
  if (!body.content) throw errors.validation("content is required");
  return parseSchema({ fileName: body.fileName, content: body.content });
}

export async function commitSchema(
  pool: pg.Pool,
  input: {
    tenantId: string;
    actorUserId: string;
    name?: string;
    fileName?: string;
    content: string;
    annotations?: string;
    overrideMsgType?: string;
  }
) {
  const parsed = parseSchema({ fileName: input.fileName, content: input.content });
  const blocking = parsed.findings.some((f) => f.severity === "error") || parsed.fieldCount === 0;
  if (blocking) throw errors.validation(parsed.findings[0]?.message || "Schema cannot be imported");
  const code = input.overrideMsgType || parsed.msgType || `custom.${prefixedId("msg")}`;
  await createCustomMessageType(pool, {
    tenantId: input.tenantId,
    actorUserId: input.actorUserId,
    code,
    name: input.name || parsed.name || code,
    version: parsed.version,
    fields: parsed.fields.map((field) => ({
      id: field.fieldKey,
      label: field.label,
      type: field.dataType,
      required: field.mandatory,
      xpath: field.xpath,
      occurs: field.occurs,
      constraints: field.constraints as FieldConstraints | undefined,
    })),
  });
  return withTenant(pool, input.tenantId, async (client) => {
    const id = prefixedId("sch");
    await client.query(
      `INSERT INTO schemas (
         id, tenant_id, name, file_name, format, detected_format_confidence, msg_type_code, namespace, version,
         field_count, size_bytes, checksum_sha256, status, annotations, findings, imported_by, etag
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'imported',$13,$14,$15,$16)`,
      [
        id,
        input.tenantId,
        input.name || parsed.name || code,
        input.fileName || "upload",
        parsed.format,
        parsed.confidence,
        code,
        parsed.namespace || null,
        parsed.version || "1",
        parsed.fieldCount,
        Buffer.byteLength(input.content),
        etagFrom(input.content).replaceAll('"', ""),
        input.annotations || null,
        JSON.stringify(parsed.findings),
        input.actorUserId,
        etagFrom(id),
      ]
    );
    // PEER REVIEW (2026-11-12, universal History/Notes/Versions rollout to "schema" --
    // IMP-PLAT001 Phase 2): the schemas table's own row never had a create audit event --
    // createCustomMessageType() above audits resourceType "message_type", a different
    // entity -- so getHistory({resourceType:"schema"}) had nothing to show until the first
    // update or delete. Added here so a schema's History always starts with its own
    // registration, the same way every other asset type's does.
    const created = await client.query(`SELECT * FROM schemas WHERE id = $1`, [id]);
    await auditedCreate(client, {
      tenantId: input.tenantId,
      actorUserId: input.actorUserId,
      action: "schema.create",
      resourceType: "schema",
      resourceId: id,
      row: created.rows[0],
    });
    return { id, msgType: code, format: parsed.format, fieldCount: parsed.fieldCount, findings: parsed.findings };
  });
}

export async function listSchemas(pool: pg.Pool, tenantId: string) {
  return withTenant(pool, tenantId, async (client) => {
    const result = await client.query(`SELECT * FROM schemas WHERE deleted_at IS NULL ORDER BY created_at DESC`);
    return result.rows;
  });
}

export async function getSchema(pool: pg.Pool, tenantId: string, id: string) {
  return withTenant(pool, tenantId, async (client) => {
    const result = await client.query(`SELECT * FROM schemas WHERE id = $1 AND deleted_at IS NULL`, [id]);
    if (!result.rowCount) throw errors.notFound("Schema not found");
    return result.rows[0];
  });
}

export async function updateSchema(
  pool: pg.Pool,
  input: { tenantId: string; actorUserId: string; id: string; ifMatch: string; patch: { name?: string; annotations?: string } }
) {
  return withTenant(pool, input.tenantId, async (client) => {
    const current = await client.query(`SELECT * FROM schemas WHERE id = $1 AND deleted_at IS NULL`, [input.id]);
    if (!current.rowCount) throw errors.notFound("Schema not found");
    if (current.rows[0].etag !== input.ifMatch) throw errors.precondition();
    const nextEtag = etagFrom(`${input.id}:${Date.now()}`);
    await client.query(
      `UPDATE schemas SET name = COALESCE($1, name), annotations = COALESCE($2, annotations), etag = $3, updated_at = now() WHERE id = $4`,
      [input.patch.name, input.patch.annotations, nextEtag, input.id]
    );
    const updated = await client.query(`SELECT * FROM schemas WHERE id = $1`, [input.id]);
    await auditedUpdate(client, {
      tenantId: input.tenantId,
      actorUserId: input.actorUserId,
      action: "schema.update",
      resourceType: "schema",
      resourceId: input.id,
      before: current.rows[0],
      after: updated.rows[0],
    });
    return updated.rows[0];
  });
}

export async function listFieldRules(pool: pg.Pool, tenantId: string) {
  return withTenant(pool, tenantId, async (client) => {
    const result = await client.query(`SELECT * FROM field_rules WHERE deleted_at IS NULL ORDER BY name`);
    return result.rows;
  });
}

export async function getFieldRule(pool: pg.Pool, tenantId: string, id: string) {
  return withTenant(pool, tenantId, async (client) => {
    const result = await client.query(`SELECT * FROM field_rules WHERE id = $1 AND deleted_at IS NULL`, [id]);
    if (!result.rowCount) throw errors.notFound("Field rule not found");
    return result.rows[0];
  });
}

export async function createFieldRule(pool: pg.Pool, tenantId: string, actorUserId: string, raw: Record<string, unknown>) {
  let rule: FieldRule;
  try {
    rule = validateFieldRule({
      name: raw.name as string,
      fieldType: (raw.fieldType || raw.field_type) as string,
      constraintKind: (raw.constraintKind || raw.constraint_kind) as FieldRule["constraintKind"],
      constraint: (raw.constraint || raw.constraint_json || {}) as Record<string, unknown>,
    });
  } catch (error) {
    throw errors.validation((error as Error).message);
  }
  return withTenant(pool, tenantId, async (client) => {
    const existing = await client.query(
      `SELECT id FROM field_rules WHERE tenant_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL`,
      [tenantId, rule.name]
    );
    if (existing.rowCount) throw errors.conflict("A field rule with this name already exists");
    const id = prefixedId("frl");
    const etag = etagFrom(`${rule.name}:1`);
    await client.query(
      `INSERT INTO field_rules (id, tenant_id, name, field_type, constraint_kind, constraint_json, etag, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, tenantId, rule.name, rule.fieldType, rule.constraintKind, rule.constraint, etag, actorUserId]
    );
    const created = await client.query(`SELECT * FROM field_rules WHERE id = $1`, [id]);
    await auditedCreate(client, {
      tenantId,
      actorUserId,
      action: "field-rule.create",
      resourceType: "field_rule",
      resourceId: id,
      row: created.rows[0],
    });
    return created.rows[0];
  });
}

export async function previewGeneration(
  pool: pg.Pool,
  tenantId: string,
  input: { messageTypeCode: string; count?: number; seed?: string; batchNumber?: string }
) {
  const type = await getMessageType(pool, tenantId, input.messageTypeCode);
  const rules = (await listFieldRules(pool, tenantId)).map((row) => ({
    name: row.name,
    fieldType: row.field_type,
    constraintKind: row.constraint_kind,
    constraint: row.constraint_json,
  }));
  const messages = generateBatch(
    type.code,
    type.fields.map((field: { id: string; type: string; required?: boolean; constraints?: FieldConstraints | null }) => ({
      fieldKey: field.id,
      dataType: field.type,
      mandatory: field.required,
      ...(field.constraints ? { constraints: field.constraints } : {}),
    })),
    {
      batchNumber: input.batchNumber || "B001",
      count: input.count || 1,
      seed: input.seed,
      rules,
    }
  );
  return { messageType: type.code, count: messages.length, messages };
}

export async function persistGeneratedMessages(
  pool: pg.Pool,
  tenantId: string,
  messages: Array<{
    testDataId: string;
    batchNumber: string;
    testCaseNumber?: string;
    messageTypeCode: string;
    payload: Record<string, unknown>;
    schemaValid: boolean;
    isAdversarial: boolean;
    generationParams: Record<string, unknown>;
  }>
) {
  return withTenant(pool, tenantId, async (client) => {
    for (const message of messages) {
      await client.query(
        `INSERT INTO generated_messages (
           id, tenant_id, test_data_id, batch_number, test_case_number, message_type_code, payload, schema_valid, is_adversarial, generation_params
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          prefixedId("msg"),
          tenantId,
          message.testDataId,
          message.batchNumber,
          message.testCaseNumber || null,
          message.messageTypeCode,
          message.payload,
          message.schemaValid,
          message.isAdversarial,
          message.generationParams,
        ]
      );
    }
    return { stored: messages.length };
  });
}
