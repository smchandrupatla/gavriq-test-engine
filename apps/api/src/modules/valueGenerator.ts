import { defined } from "../kernel/assert.ts";
/**
 * Constraint-aware test values.
 *
 * A field imported from a scheme carries the facets its value must satisfy (enumeration,
 * pattern, lengths, numeric range and digits). The generator used to ignore them: every
 * text field became "SB-1A2B3C4D", every number 1 and every date a full timestamp, so
 * generated data failed the very scheme it was generated for. valueFor() produces a value
 * that satisfies the constraints; violations() reports every constraint a value breaks,
 * which is what makes a message's schemaValid flag mean something.
 */

export type FieldConstraints = {
  base?: string;
  enum?: string[];
  pattern?: string;
  length?: number;
  minLength?: number;
  maxLength?: number;
  minInclusive?: string | number;
  maxInclusive?: string | number;
  minExclusive?: string | number;
  maxExclusive?: string | number;
  totalDigits?: number;
  fractionDigits?: number;
};

type Rng = () => number;

function int(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

// ---------------------------------------------------------------------------------------
// Strings from a regular expression (the subset XSD and JSON Schema patterns use):
// literals, escapes (\d \w \s \. ...), classes ([A-Z0-9], [^...]), groups with |,
// and the quantifiers ? * + {n} {n,} {n,m}. Anchors are ignored.
// ---------------------------------------------------------------------------------------

type Piece = { atom: Atom; min: number; max: number };
type Atom =
  | { kind: "chars"; chars: string }
  | { kind: "group"; alternatives: Piece[][] };

const DIGITS = "0123456789";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LOWER = "abcdefghijklmnopqrstuvwxyz";
const WORD = UPPER + LOWER + DIGITS + "_";
const PRINTABLE = UPPER + LOWER + DIGITS + " -_.,/";

function escapeClass(ch: string): string {
  switch (ch) {
    case "d": return DIGITS;
    case "w": return WORD;
    case "s": return " ";
    case "D": return UPPER + LOWER;
    case "W": return " -.";
    case "S": return UPPER + DIGITS;
    case "i": case "c": return UPPER + LOWER; // XSD name-start / name characters
    default: return ch;
  }
}

class PatternParser {
  private pos = 0;
  constructor(private readonly src: string) {}

  parse(): Piece[][] {
    return this.alternatives();
  }

  private alternatives(): Piece[][] {
    const out: Piece[][] = [];
    let current: Piece[] = [];
    while (this.pos < this.src.length) {
      const ch = defined(this.src[this.pos], "the pattern character");
      if (ch === ")") break;
      if (ch === "|") { this.pos++; out.push(current); current = []; continue; }
      const atom = this.atom();
      if (atom) current.push(this.quantified(atom));
    }
    out.push(current);
    return out;
  }

  private atom(): Atom | null {
    const ch = defined(this.src[this.pos++], "the pattern atom");
    if (ch === "^" || ch === "$") return null;
    if (ch === "(") {
      if (this.src.startsWith("?:", this.pos)) this.pos += 2;
      const alternatives = this.alternatives();
      if (this.src[this.pos] === ")") this.pos++;
      return { kind: "group", alternatives };
    }
    if (ch === "[") return { kind: "chars", chars: this.charClass() };
    if (ch === "\\") return { kind: "chars", chars: escapeClass(this.src[this.pos++] || "\\") };
    if (ch === ".") return { kind: "chars", chars: UPPER + DIGITS };
    return { kind: "chars", chars: ch };
  }

  private charClass(): string {
    let negate = false;
    if (this.src[this.pos] === "^") { negate = true; this.pos++; }
    let chars = "";
    while (this.pos < this.src.length && this.src[this.pos] !== "]") {
      let ch = defined(this.src[this.pos++], "the character-class member");
      if (ch === "\\") { chars += escapeClass(this.src[this.pos++] || ""); continue; }
      const end = this.src[this.pos + 1];
      if (this.src[this.pos] === "-" && end && end !== "]") {
        this.pos += 2;
        for (let c = ch.charCodeAt(0); c <= end.charCodeAt(0); c++) chars += String.fromCharCode(c);
        continue;
      }
      chars += ch;
    }
    this.pos++; // ]
    if (negate) return [...PRINTABLE].filter((c) => !chars.includes(c)).join("") || "X";
    return chars || "X";
  }

  private quantified(atom: Atom): Piece {
    const ch = this.src[this.pos];
    if (ch === "?") { this.pos++; return { atom, min: 0, max: 1 }; }
    if (ch === "*") { this.pos++; return { atom, min: 0, max: 3 }; }
    if (ch === "+") { this.pos++; return { atom, min: 1, max: 4 }; }
    if (ch === "{") {
      const close = this.src.indexOf("}", this.pos);
      const m = /^\{(\d+)(,(\d*))?\}$/.exec(this.src.slice(this.pos, close + 1));
      if (m) {
        this.pos = close + 1;
        const min = Number(m[1]);
        const max = m[2] === undefined ? min : m[3] ? Number(m[3]) : min + 3;
        return { atom, min, max };
      }
    }
    return { atom, min: 1, max: 1 };
  }
}

/** Longest string a generated-from-pattern value may be, and the most loop steps one generation may take (KAN-2677). */
const MAX_PATTERN_OUTPUT = 4096;
const MAX_PATTERN_STEPS = 50_000;
/** Largest repeat count a single quantifier may ask for; `{999999999}` is cut to this. */
const MAX_PATTERN_REPEAT = 256;

/**
 * Builds one string from the parsed pattern. `budget` is shared by every nested call, so repeats inside repeats
 * cannot multiply past MAX_PATTERN_OUTPUT characters or MAX_PATTERN_STEPS loop steps, whatever the pattern says.
 */
function render(alternatives: Piece[][], rng: Rng, budget = { chars: MAX_PATTERN_OUTPUT, steps: MAX_PATTERN_STEPS }): string {
  let out = "";
  for (const { atom, min, max } of pick(rng, alternatives)) {
    const times = int(rng, Math.min(min, MAX_PATTERN_REPEAT), Math.min(max, MAX_PATTERN_REPEAT));
    for (let i = 0; i < times; i++) {
      if (budget.chars <= 0 || --budget.steps <= 0) return out;
      if (atom.kind === "chars") { out += pick(rng, [...atom.chars]); budget.chars--; }
      else out += render(atom.alternatives, rng, budget);
    }
  }
  return out;
}

export function stringFromPattern(pattern: string, rng: Rng): string {
  try {
    return render(new PatternParser(pattern).parse(), rng);
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------------------------

function num(value: string | number | undefined): number | undefined {
  if (value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Anchored test of an XSD/JSON Schema pattern (both mean the whole value).
 * A pattern or value that is very long, or whose shape can backtrack catastrophically (a group that ends in an
 * unbounded quantifier and is itself repeated without a bound, such as `(a+)+`; a bounded group such as `(\d{3})+` is
 * run and judged normally), is not run: it is not held against the value, the same as a
 * pattern JavaScript cannot compile. The shape test is a heuristic that catches the common cases, not a proof (KAN-2677).
 */
export function matchesPattern(value: string, pattern: string): boolean {
  if (pattern.length > 1000 || value.length > 10_000) return true;
  if (/\((?:[^()\\]|\\.)*[+*]\)(?:[+*]|\{\d+,\})/.test(pattern)) return true;
  try {
    return new RegExp(`^(?:${pattern.replace(/^\^/, "").replace(/\$$/, "")})$`, "u").test(value);
  } catch {
    return true; // a pattern JavaScript cannot compile is not held against the value
  }
}

function lengthBounds(c: FieldConstraints, fallbackMax: number): { min: number; max: number } {
  if (c.length !== undefined) return { min: c.length, max: c.length };
  const min = c.minLength ?? 1;
  const max = Math.max(min, c.maxLength ?? Math.max(min, fallbackMax));
  return { min, max };
}

function numericValue(kind: "integer" | "decimal", c: FieldConstraints, rng: Rng): number {
  const fraction = kind === "integer" ? 0 : Math.min(c.fractionDigits ?? 2, 6);
  const step = 10 ** -fraction;
  const minExclusive = num(c.minExclusive);
  const maxExclusive = num(c.maxExclusive);
  let lo = num(c.minInclusive) ?? (minExclusive !== undefined ? minExclusive + step : kind === "integer" ? 1 : 1);
  let hi = num(c.maxInclusive) ?? (maxExclusive !== undefined ? maxExclusive - step : kind === "integer" ? 9999 : 25000);
  if (c.totalDigits !== undefined) {
    const cap = 10 ** (c.totalDigits - fraction) - step;
    hi = Math.min(hi, cap);
    lo = Math.min(lo, hi);
  }
  if (hi < lo) hi = lo;
  const raw = lo + rng() * (hi - lo);
  const rounded = Number(raw.toFixed(fraction));
  return Math.min(hi, Math.max(lo, rounded));
}

function isoDate(rng: Rng): string {
  const d = new Date(Date.UTC(2026, int(rng, 0, 11), int(rng, 1, 28)));
  return d.toISOString().slice(0, 10);
}

function isoDateTime(rng: Rng): string {
  const d = new Date(Date.UTC(2026, int(rng, 0, 11), int(rng, 1, 28), int(rng, 0, 23), int(rng, 0, 59), int(rng, 0, 59)));
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

const INTEGER_BASES = /^(integer|int|long|short|byte|nonNegativeInteger|positiveInteger|unsigned(Long|Int|Short|Byte))$/;

/**
 * A value for `dataType` that satisfies `constraints`, or undefined when the constraints
 * say nothing the data type's own generator does not already cover (so callers keep their
 * domain-aware defaults: correlated country/currency/IBAN, names, addresses).
 */
export function valueFor(dataType: string, constraints: FieldConstraints | undefined, rng: Rng): unknown {
  const c = constraints || {};
  const base = c.base || "";
  if (c.enum?.length) {
    const choice = pick(rng, c.enum);
    return dataType === "number" || INTEGER_BASES.test(base) ? Number(choice) : dataType === "amount" ? Number(choice) : choice;
  }
  if (dataType === "boolean" || base === "boolean") return rng() < 0.5;
  if (dataType === "date" || base === "date") return isoDate(rng);
  if (dataType === "datetime" || base === "dateTime") return isoDateTime(rng);
  if (dataType === "number" || INTEGER_BASES.test(base)) {
    return numericValue("integer", { ...c, minInclusive: c.minInclusive ?? (base === "positiveInteger" ? 1 : c.minInclusive) }, rng);
  }
  if (dataType === "amount" || base === "decimal" || base === "float" || base === "double") {
    if (c.minInclusive === undefined && c.maxInclusive === undefined && c.minExclusive === undefined && c.maxExclusive === undefined && c.totalDigits === undefined && c.fractionDigits === undefined) return undefined;
    return numericValue("decimal", c, rng);
  }
  if (c.pattern) {
    const bounds = lengthBounds(c, 64);
    for (let attempt = 0; attempt < 8; attempt++) {
      const value = stringFromPattern(c.pattern, rng);
      if (value.length >= bounds.min && value.length <= bounds.max && matchesPattern(value, c.pattern)) return value;
    }
    return undefined;
  }
  if (c.length !== undefined || c.maxLength !== undefined || c.minLength !== undefined) {
    const { min, max } = lengthBounds(c, 12);
    const length = int(rng, min, Math.min(max, Math.max(min, 16)));
    let out = "";
    for (let i = 0; i < length; i++) out += pick(rng, [...(UPPER + DIGITS)]);
    return out;
  }
  return undefined;
}

/** Every constraint `value` breaks, as short readable reasons. Empty means valid. */
export function violations(value: unknown, dataType: string, constraints: FieldConstraints | undefined): string[] {
  const c = constraints || {};
  const out: string[] = [];
  if (value === undefined || value === null || value === "") return out;
  const text = String(value);
  if (c.enum?.length && !c.enum.map(String).includes(text)) out.push(`not one of ${c.enum.join(", ")}`);
  if (c.pattern && !matchesPattern(text, c.pattern)) out.push(`does not match ${c.pattern}`);
  if (c.length !== undefined && text.length !== c.length) out.push(`length ${text.length}, expected ${c.length}`);
  if (c.maxLength !== undefined && text.length > c.maxLength) out.push(`longer than ${c.maxLength}`);
  if (c.minLength !== undefined && text.length < c.minLength) out.push(`shorter than ${c.minLength}`);
  const numeric = dataType === "number" || dataType === "amount" || INTEGER_BASES.test(c.base || "") || c.base === "decimal";
  if (numeric) {
    const n = Number(value);
    if (!Number.isFinite(n)) out.push("not a number");
    else {
      const lo = num(c.minInclusive), hi = num(c.maxInclusive), loX = num(c.minExclusive), hiX = num(c.maxExclusive);
      if (lo !== undefined && n < lo) out.push(`below ${lo}`);
      if (hi !== undefined && n > hi) out.push(`above ${hi}`);
      if (loX !== undefined && n <= loX) out.push(`not above ${loX}`);
      if (hiX !== undefined && n >= hiX) out.push(`not below ${hiX}`);
      const [whole = "", fraction = ""] = String(Math.abs(n)).split(".");
      if (c.fractionDigits !== undefined && fraction.length > c.fractionDigits) out.push(`more than ${c.fractionDigits} decimals`);
      if (c.totalDigits !== undefined && (whole.replace(/^0+/, "") + fraction).length > c.totalDigits) out.push(`more than ${c.totalDigits} digits`);
    }
  }
  if ((dataType === "date" || c.base === "date") && !/^\d{4}-\d{2}-\d{2}$/.test(text)) out.push("not a date (YYYY-MM-DD)");
  return out;
}
