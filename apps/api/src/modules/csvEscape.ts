import { defined } from "../kernel/assert.ts";
/**
 * Shared CSV field escape for operator downloads (IMP-CSV001).
 * Quotes delimiter/quote/newline cells and prefixes spreadsheet formula triggers
 * so Excel/LibreOffice treat them as text.
 */

const FORMULA_TRIGGER = /^[=+\-@\t\r]/;

/** Prefix formula-leading cells with one apostrophe. An existing leading apostrophe is left as-is. */
function neutralizeSpreadsheetFormula(value: string): string {
  if (FORMULA_TRIGGER.test(value)) return `'${value}`;
  return value;
}

export function csvEscape(value: string | number | null | undefined): string {
  const raw = value === undefined || value === null ? "" : String(value);
  const guarded = neutralizeSpreadsheetFormula(raw);
  if (/[",\n\r]/.test(guarded)) return `"${guarded.replaceAll('"', '""')}"`;
  return guarded;
}

/** Split one CSV record, honouring quotes. Does not strip formula guards. */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = defined(line[i], "the CSV character");
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      out.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  out.push(current);
  return out;
}
