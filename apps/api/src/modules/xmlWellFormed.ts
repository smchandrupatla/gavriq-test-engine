/**
 * XML well-formedness check for Import Scheme (KAN-2592).
 *
 * The XSD readers (xsdModel.ts, schemaParser.ts) are tolerant by design: they scan tags and
 * never ask whether the file is XML at all, so a file cut off half way through still produced
 * a field list and was reported "Well-formed". This runs the already-bundled XML parser over
 * the content first and returns the first fatal problem, or null when the document is sound.
 *
 * Only fatal errors count. Recoverable ones (an unknown entity, an unquoted attribute value)
 * are warnings in the parser and stay accepted, as they were before this check existed.
 */
import { DOMParser } from "@xmldom/xmldom";
import { MAX_MAX_FILE_SIZE_BYTES, describeFileSize } from "./importSchemaConfig.ts";

/** Deepest element nesting any scheme file may have (KAN-2634). Real ISO 20022 and
 *  field-list schemas stay far below this; the readers walk the tree recursively, so a file
 *  nested tens of thousands of levels deep would otherwise overflow the call stack. */
export const MAX_XML_DEPTH = 100;

/** Largest scheme file any reader will parse, in bytes: the product's own ceiling for the
 *  configurable upload limit (Configuration > Import schema limits), so a route that forgot
 *  the per-tenant size check still cannot be handed an unbounded file. */
export const MAX_XML_BYTES = MAX_MAX_FILE_SIZE_BYTES;

/**
 * Refuses a hostile XML file before it reaches any XML reader (KAN-2634): too large, a DOCTYPE
 * or ENTITY declaration (the only way to define an external entity (XXE) or an entity-expansion
 * bomb, so nothing is ever expanded or fetched), or nesting deeper than MAX_XML_DEPTH. The
 * scan is one bounded pass over the text with no backtracking.
 *
 * @param content the full text of the file
 * @returns a short human-readable reason when the file must be refused, else null
 */
export function xmlHostileProblem(content: string): string | null {
  const text = String(content ?? "");
  if (Buffer.byteLength(text, "utf8") > MAX_XML_BYTES) return `the file is larger than ${describeFileSize(MAX_XML_BYTES)}, the most a schema file may be`;
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(text)) return "it contains a DOCTYPE or ENTITY declaration, which a schema file may not have (external entities and entity expansion are never processed)";
  const skipTo = (terminator: string, from: number) => {
    const end = text.indexOf(terminator, from);
    return end < 0 ? text.length : end + terminator.length;
  };
  let depth = 0;
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf("<", at);
    if (open < 0) break;
    if (text.startsWith("<!--", open)) { at = skipTo("-->", open + 4); continue; }
    if (text.startsWith("<![CDATA[", open)) { at = skipTo("]]>", open + 9); continue; }
    if (text.startsWith("<?", open)) { at = skipTo("?>", open + 2); continue; }
    if (text.startsWith("<!", open)) { at = skipTo(">", open + 2); continue; }
    if (text[open + 1] === "/") {
      depth = Math.max(0, depth - 1);
      at = skipTo(">", open + 2);
      continue;
    }
    let quote = "";
    let end = open + 1;
    for (; end < text.length; end++) {
      const c = text[end];
      if (quote) { if (c === quote) quote = ""; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
    }
    if (end >= text.length) break;
    if (text[end - 1] !== "/") {
      depth++;
      if (depth > MAX_XML_DEPTH) return `its elements are nested more than ${MAX_XML_DEPTH} levels deep`;
    }
    at = end + 1;
  }
  return null;
}

/**
 * @param content the full text of the file
 * @returns a short human-readable reason when the content is not well-formed XML, else null
 */
export function xmlWellFormedProblem(content: string): string | null {
  const text = String(content ?? "").replace(/^﻿/, "");
  if (!text.trim()) return "the file is empty";
  let problem: string | null = null;
  try {
    new DOMParser({
      onError: (level, message) => {
        if (level === "fatalError" && problem === null) problem = firstLine(message);
      },
    }).parseFromString(text, "application/xml");
  } catch (error) {
    problem ??= firstLine((error as Error).message || "the file could not be read as XML");
  }
  return problem;
}

function firstLine(message: string): string {
  const line = String(message).split(/\r?\n/)[0]?.replace(/\\"/g, '"').trim() ?? "";
  const capped = line.length > 160 ? `${line.slice(0, 157)}...` : line;
  return capped || "the file could not be read as XML";
}
