type ConstraintKind = "range" | "fixed" | "enum" | "correlated";

export type FieldRule = {
  id?: string;
  name: string;
  fieldType: string;
  constraintKind: ConstraintKind;
  constraint: Record<string, unknown>;
};

export const COUNTRY_CURRENCY: Record<string, string> = {
  AU: "AUD",
  SG: "SGD",
  GB: "GBP",
  US: "USD",
  DE: "EUR",
  FR: "EUR",
  NL: "EUR",
  JP: "JPY",
};

export const COUNTRY_IBAN_PREFIX: Record<string, string> = {
  AU: "AU",
  SG: "SG",
  GB: "GB",
  US: "US",
  DE: "DE",
  FR: "FR",
  NL: "NL",
  JP: "JP",
};

const KINDS = new Set<ConstraintKind>(["range", "fixed", "enum", "correlated"]);

export function validateFieldRule(input: Partial<FieldRule>): FieldRule {
  if (!input.name?.trim()) {
    throw Object.assign(new Error("name is required"), { code: "validation_failed" });
  }
  if (!input.fieldType?.trim()) {
    throw Object.assign(new Error("fieldType is required"), { code: "validation_failed" });
  }
  if (!input.constraintKind || !KINDS.has(input.constraintKind)) {
    throw Object.assign(new Error("constraintKind must be range, fixed, enum, or correlated"), { code: "validation_failed" });
  }
  const constraint = input.constraint ?? {};
  if (input.constraintKind === "range") {
    const min = Number(constraint.min);
    const max = Number(constraint.max);
    if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
      throw Object.assign(new Error("range requires numeric min <= max"), { code: "validation_failed" });
    }
  }
  if (input.constraintKind === "fixed" && constraint.value === undefined) {
    throw Object.assign(new Error("fixed requires value"), { code: "validation_failed" });
  }
  if (input.constraintKind === "enum") {
    if (!Array.isArray(constraint.values) || constraint.values.length === 0) {
      throw Object.assign(new Error("enum requires a non-empty values array"), { code: "validation_failed" });
    }
  }
  if (input.constraintKind === "correlated" && !constraint.withField) {
    throw Object.assign(new Error("correlated requires withField"), { code: "validation_failed" });
  }
  return {
    name: input.name.trim(),
    fieldType: input.fieldType,
    constraintKind: input.constraintKind,
    constraint,
  };
}

export function applyFieldRule(rule: FieldRule, current: unknown, context: Record<string, unknown>): unknown {
  const c = rule.constraint;
  switch (rule.constraintKind) {
    case "fixed":
      return c.value;
    case "enum": {
      const values = c.values as unknown[];
      if (values.includes(current)) return current;
      return values[0];
    }
    case "range": {
      const min = Number(c.min);
      const max = Number(c.max);
      const n = Number(current);
      if (Number.isFinite(n) && n >= min && n <= max) return n;
      return min;
    }
    case "correlated": {
      const source = String(context[String(c.withField)] ?? "");
      if (rule.fieldType === "currency") return COUNTRY_CURRENCY[source] ?? current;
      if (rule.fieldType === "iban") return `${COUNTRY_IBAN_PREFIX[source] || source}${String(current ?? "").replace(/^[A-Z]{2}/, "")}`;
      if (rule.fieldType === "bic") return `${(source || "XX").padEnd(4, "X").slice(0, 4)}XXXX`;
      return current;
    }
    default:
      return current;
  }
}

export function ruleSatisfied(rule: FieldRule, value: unknown, context: Record<string, unknown>): boolean {
  const c = rule.constraint;
  switch (rule.constraintKind) {
    case "fixed":
      return value === c.value;
    case "enum":
      return (c.values as unknown[]).includes(value);
    case "range": {
      const n = Number(value);
      return Number.isFinite(n) && n >= Number(c.min) && n <= Number(c.max);
    }
    case "correlated": {
      const source = String(context[String(c.withField)] ?? "");
      if (rule.fieldType === "currency") return value === COUNTRY_CURRENCY[source];
      if (rule.fieldType === "iban") return String(value).startsWith(COUNTRY_IBAN_PREFIX[source] || source);
      if (rule.fieldType === "bic") return String(value).startsWith((source || "XX").slice(0, 2));
      return true;
    }
    default:
      return true;
  }
}
