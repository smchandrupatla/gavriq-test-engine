import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type OfficialField = {
  id: string;
  label: string;
  xpath: string;
  type: string;
  required: boolean;
  occurs: string;
  group?: string;
  description?: string;
};

type OfficialMessage = {
  code: string;
  root: string;
  fieldCount: number;
  mandatory: number;
  fields: OfficialField[];
};

type Book = {
  source: { xsd: string; mdr: string; approved: string };
  messages: Record<string, OfficialMessage>;
  datatypes: Record<string, { enums: string[]; pattern: string | null }>;
};

const bookPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "iso/pain-initiation-2026.json");

const EMPTY_BOOK: Book = {
  source: { xsd: "", mdr: "", approved: "" },
  messages: {},
  datatypes: {},
};

// The official MDR/XSD-derived book is optional content, not something every
// deployment ships with -- callers (catalogIndex/catalogMessage) already have a
// documented fallback to the small hand-authored ISO_CATALOG demo seed for exactly
// this case. Previously this threw ENOENT unconditionally when the file was absent,
// which made that fallback unreachable and took down every /api/v1/catalog/iso*
// request instead of just quietly not offering official-book results.
export function loadPainInitiationBook(): Book {
  try {
    return JSON.parse(readFileSync(bookPath, "utf8")) as Book;
  } catch {
    return EMPTY_BOOK;
  }
}

export function officialMessage(code: string) {
  return loadPainInitiationBook().messages[code];
}

export function officialIndex() {
  const book = loadPainInitiationBook();
  return Object.values(book.messages).map((message) => ({
    code: message.code,
    name: message.code,
    family: "pain",
    version: message.code.split(".")[3],
    fieldCount: message.fieldCount,
    mandatoryCount: message.mandatory,
    optionalCount: message.fieldCount - message.mandatory,
    source: book.source,
    xpaths: message.fields.slice(0, 20).map((field) => field.xpath),
  }));
}
