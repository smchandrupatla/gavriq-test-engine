/**
 * Country codes and their spelling variants for the geography condition.
 *
 * No list of names ships with Sand Bench. The spelling variants of a country come from the
 * runtime's own Unicode CLDR data (Intl.DisplayNames) in several languages, so "CU" also
 * matches "Kuba" and "Cuba"; a rule adds its own variants (a region, a city, a misspelling)
 * through the condition's `variants` parameter. User-assigned codes (AA, QM-QZ, XA-XZ, ZZ)
 * have no CLDR name worth matching, so they match only the variants the rule supplies: that
 * is how the starter templates describe a synthetic sanctioned jurisdiction without naming a
 * real one.
 */

/** Languages whose country names count as spelling variants. */
const VARIANT_LANGUAGES = ["en", "fr", "de", "es", "it", "pt", "nl", "ru", "uk", "tr", "ar", "zh"] as const;

/** True for an ISO 3166-1 alpha-2 shape (two capital letters). */
export function isCountryCode(value: unknown): boolean {
  return typeof value === "string" && /^[A-Z]{2}$/.test(value);
}

/** True for a code ISO 3166 leaves to users (AA, QM-QZ, XA-XZ, ZZ). */
export function isUserAssignedCode(code: string): boolean {
  return code === "AA" || code === "ZZ" || /^Q[M-Z]$/.test(code) || /^X[A-Z]$/.test(code);
}

/** Lower case, no accents, single spaces: the form two spellings are compared in. */
export function foldText(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const displayNames = new Map<string, Intl.DisplayNames>();

// A runtime without full ICU data answers in English instead of the asked language; it never
// throws for a well-formed language tag, so no fallback is needed here.
function namesIn(language: string): Intl.DisplayNames {
  let names = displayNames.get(language);
  if (!names) {
    names = new Intl.DisplayNames([language], { type: "region", fallback: "none" });
    displayNames.set(language, names);
  }
  return names;
}

/** The CLDR names of a country in every VARIANT_LANGUAGES language, folded and de-duplicated. */
export function builtInVariants(code: string): string[] {
  if (!isCountryCode(code) || isUserAssignedCode(code)) return [];
  const out = new Set<string>();
  for (const language of VARIANT_LANGUAGES) {
    const name = namesIn(language).of(code);
    if (name && name !== code) out.add(foldText(name));
  }
  return [...out].filter((v) => v.length >= 3);
}

const BIC = /^[A-Z]{4}([A-Z]{2})[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/;
const IBAN = /^([A-Z]{2})\d{2}[A-Z0-9]{8,30}$/;

/**
 * Which of the wanted codes a single field value points at, and how:
 *  - "code":    the value is the code itself (CU), compared in capitals after trimming;
 *  - "bic":     the field holds a BIC (its type is bic, or its element is BICFI, BIC or
 *               AnyBIC) and the BIC's country letters (5 and 6) are the code;
 *  - "iban":    the field holds an IBAN (type iban, or element IBAN) that starts with the code;
 *  - "variant": spelling variants are on and a variant appears in the text as whole words.
 * Returns null when the value names none of them.
 */
export function geographyMatch(
  value: unknown,
  codes: string[],
  options: { includeSpellingVariants?: boolean; variants?: Record<string, string[]>; field?: { type?: string; element?: string } } = {}
): { code: string; how: "code" | "bic" | "iban" | "variant"; matched: string } | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const upper = raw.toUpperCase().replace(/\s+/g, "");
  for (const code of codes) {
    if (raw.toUpperCase() === code) return { code, how: "code", matched: raw };
  }
  // A value is only read as a BIC or an IBAN when the field is one: an ordinary name such as
  // "Martinez" has the shape of a BIC (MART-IN-EZ) and must not count as a country.
  const type = String(options.field?.type || "").toLowerCase();
  const element = String(options.field?.element || "");
  const bic = type === "bic" || /^(BICFI|BIC|AnyBIC|BICOrBEI)$/.test(element) ? BIC.exec(upper) : null;
  const bicCode = bic?.[1];
  if (bicCode !== undefined && codes.includes(bicCode)) return { code: bicCode, how: "bic", matched: raw };
  const iban = type === "iban" || element === "IBAN" ? IBAN.exec(upper) : null;
  const ibanCode = iban?.[1];
  if (ibanCode !== undefined && codes.includes(ibanCode)) return { code: ibanCode, how: "iban", matched: raw };
  if (!options.includeSpellingVariants) return null;
  const folded = ` ${foldText(raw)} `;
  for (const code of codes) {
    const candidates = [...builtInVariants(code), ...(options.variants?.[code] || []).map(foldText)].filter(Boolean);
    for (const variant of candidates) {
      if (folded.includes(` ${variant} `)) return { code, how: "variant", matched: variant };
    }
  }
  return null;
}
