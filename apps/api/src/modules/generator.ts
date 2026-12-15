import { createHash, randomBytes } from "node:crypto";
import {
  applyFieldRule,
  COUNTRY_CURRENCY,
  COUNTRY_IBAN_PREFIX,
  type FieldRule,
  ruleSatisfied,
} from "./fieldRules.ts";
import { valueFor, violations, type FieldConstraints } from "./valueGenerator.ts";

export type CatalogField = {
  fieldKey: string;
  dataType: string;
  mandatory?: boolean;
  /** Facets from the source scheme; generated values satisfy them. */
  constraints?: FieldConstraints | null;
};

export type GenerationOptions = {
  batchNumber: string;
  testCaseNumber?: string;
  count?: number;
  seed?: string;
  rules?: FieldRule[];
  badData?: boolean;
  transactionsPerMessage?: number;
};

const NAMES = ["Avery Chen", "Jordan Singh", "Riley Okonkwo", "Morgan Rossi", "Samira Haddad", "Luca Moretti"];
const STREETS = ["12 Harbour St", "88 Market Rd", "4 Station Lane", "19 King William St"];
const COUNTRIES = Object.keys(COUNTRY_CURRENCY);

export function mulberry32(seed: number) {
  return function next() {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedNumber(seed?: string): number {
  if (!seed) return Date.now() % 1_000_000_000;
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 8);
  return Number.parseInt(hex, 16);
}

function pick<T>(rng: () => number, items: T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

function digits(rng: () => number, n: number): string {
  let out = "";
  for (let i = 0; i < n; i += 1) out += Math.floor(rng() * 10).toString();
  return out;
}

export function nextTestDataId(batchNumber: string, sequence: number): string {
  return `TD-${batchNumber}-${String(sequence).padStart(6, "0")}`;
}

function ruleFor(rules: FieldRule[] | undefined, fieldType: string): FieldRule | undefined {
  return rules?.find((rule) => rule.fieldType === fieldType);
}

function rawValue(field: CatalogField, ctx: { country: string; rng: () => number }): unknown {
  const constrained = valueFor(field.dataType, field.constraints || undefined, ctx.rng);
  if (constrained !== undefined) return constrained;
  switch (field.dataType) {
    case "country":
      return ctx.country;
    case "currency":
      return COUNTRY_CURRENCY[ctx.country] || "USD";
    case "iban":
      return `${COUNTRY_IBAN_PREFIX[ctx.country] || ctx.country}${digits(ctx.rng, 2)}${digits(ctx.rng, 14)}`;
    case "bic":
      return `${ctx.country.padEnd(4, "X").slice(0, 4)}SANDXXXX`.slice(0, 8);
    case "amount":
      return Number((10 + ctx.rng() * 24990).toFixed(2));
    case "number":
      return 1 + Math.floor(ctx.rng() * 999);
    case "boolean":
      return ctx.rng() < 0.5;
    case "date":
      return new Date(Date.UTC(2026, 7, 1 + Math.floor(ctx.rng() * 28))).toISOString().slice(0, 10);
    case "datetime":
      return new Date(Date.UTC(2026, 7, 1 + Math.floor(ctx.rng() * 28))).toISOString();
    case "name":
      return pick(ctx.rng, NAMES);
    case "address":
      return `${pick(ctx.rng, STREETS)}, ${ctx.country}`;
    case "account":
      return digits(ctx.rng, 12);
    default:
      return `SB-${randomBytes(4).toString("hex").toUpperCase()}`;
  }
}

export function generateMessage(
  messageTypeCode: string,
  fields: CatalogField[],
  options: GenerationOptions,
  sequence: number
) {
  const rng = mulberry32(seedNumber(`${options.seed || "s"}:${sequence}`));
  const countryRule = ruleFor(options.rules, "country");
  const country =
    countryRule?.constraintKind === "enum"
      ? String(pick(rng, countryRule.constraint.values as string[]))
      : pick(rng, COUNTRIES);
  const ctx: Record<string, unknown> = { country };
  const payload: Record<string, unknown> = {};
  for (const field of fields) {
    let value = rawValue(field, { country, rng });
    const matching = (options.rules || []).filter((rule) => rule.fieldType === field.dataType || rule.constraint.withField === field.fieldKey);
    for (const rule of matching) {
      if (rule.fieldType === field.dataType) {
        value = applyFieldRule(rule, value, { ...ctx, ...payload });
      }
    }
    payload[field.fieldKey] = value;
    ctx[field.fieldKey] = value;
    if (field.dataType === "country") ctx.country = value;
  }
  if (options.transactionsPerMessage && payload.nbOfTxs !== undefined) {
    payload.nbOfTxs = options.transactionsPerMessage;
  }
  if (payload.ccy && payload.dbtrCtry) payload.ccy = COUNTRY_CURRENCY[String(payload.dbtrCtry)] || payload.ccy;
  if (payload.ccy && payload.ctry) payload.ccy = COUNTRY_CURRENCY[String(payload.ctry)] || payload.ccy;
  const problems = constraintViolations(fields, payload);
  return {
    testDataId: nextTestDataId(options.batchNumber, sequence),
    batchNumber: options.batchNumber,
    testCaseNumber: options.testCaseNumber || "TC-001",
    messageTypeCode,
    payload,
    schemaValid: options.badData !== true && problems.length === 0,
    isAdversarial: options.badData === true,
    generationParams: { seed: options.seed || null, country, ...(problems.length ? { violations: problems } : {}) },
  };
}

/** "field: reason" for every generated value that breaks its field's constraints. A field
 *  rule can legitimately override a value (a fixed amount, a correlated currency), so the
 *  result is reported, not silently corrected. */
function constraintViolations(fields: CatalogField[], payload: Record<string, unknown>): string[] {
  return fields.flatMap((field) =>
    field.constraints ? violations(payload[field.fieldKey], field.dataType, field.constraints).map((reason) => `${field.fieldKey}: ${reason}`) : []
  );
}

/** The most messages one batch ever holds, whatever the caller asks for (KAN-2528: also the ceiling for RUN_MAX_MESSAGES_PER_CALL). */
export const MAX_BATCH_SIZE = 10_000;

export function generateBatch(messageTypeCode: string, fields: CatalogField[], options: GenerationOptions) {
  const count = Math.max(1, Math.min(options.count || 1, MAX_BATCH_SIZE));
  return Array.from({ length: count }, (_unused, index) => generateMessage(messageTypeCode, fields, options, index + 1));
}

export function correlationsHold(payload: Record<string, unknown>): boolean {
  const country = String(payload.dbtrCtry || payload.ctry || "");
  if (country && payload.ccy && COUNTRY_CURRENCY[country] && payload.ccy !== COUNTRY_CURRENCY[country]) return false;
  const iban = payload.dbtrIban || payload.cdtrIban || payload.acctIban;
  if (country && iban && !String(iban).startsWith(COUNTRY_IBAN_PREFIX[country] || country)) return false;
  return true;
}

export function batchSatisfiesRules(messages: { payload: Record<string, unknown> }[], rules: FieldRule[]): boolean {
  return messages.every((message) =>
    rules.every((rule) => ruleSatisfied(rule, pickPayloadByType(message.payload, rule.fieldType), message.payload))
  );
}

function pickPayloadByType(payload: Record<string, unknown>, fieldType: string): unknown {
  if (fieldType === "currency") return payload.ccy;
  if (fieldType === "country") return payload.dbtrCtry || payload.ctry;
  if (fieldType === "iban") return payload.dbtrIban || payload.acctIban;
  if (fieldType === "amount") return payload.instdAmt || payload.opngBal;
  return payload[fieldType];
}
