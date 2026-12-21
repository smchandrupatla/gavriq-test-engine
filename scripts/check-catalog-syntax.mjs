#!/usr/bin/env node
/**
 * Check that every test-case catalogue file is valid code.
 *
 *   node scripts/check-catalog-syntax.mjs [repo-root]     exits 1 and names each broken file
 *
 * Why this exists: on 2026-12-20/21 three catalogue files were merged with syntax errors (pull requests #169 to #177).
 * A rewritten case was put into its file with text.replace(before, after), and "$'" in the new text pasted the rest of
 * the file into the case. With one file broken the whole catalogue stops loading, so no later change is really tested.
 * The loops that build pull requests import catalogSyntaxError() and leave out any case that would break its file.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

/** An error sentence when the text is not valid TypeScript syntax, null when it parses. */
export function catalogSyntaxError(text, fileName = 'catalogue.ts') {
  const source = ts.createSourceFile(String(fileName), text, ts.ScriptTarget.ES2022, false, ts.ScriptKind.TS);
  const first = (source.parseDiagnostics ?? [])[0];
  if (!first) return null;
  const line = typeof first.start === 'number' ? source.getLineAndCharacterOfPosition(first.start).line + 1 : 0;
  return `line ${line}: ${ts.flattenDiagnosticMessageText(first.messageText, ' ')}`;
}

/** Every broken catalogue file under a repository root, as { file, error }. */
export function brokenCatalogFiles(root = '.') {
  const dir = resolve(root, 'apps/api/src/catalog');
  return readdirSync(dir).filter((f) => f.endsWith('.ts')).sort()
    .map((f) => ({ file: `apps/api/src/catalog/${f}`, error: catalogSyntaxError(readFileSync(resolve(dir, f), 'utf8'), f) }))
    .filter((r) => r.error);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const broken = brokenCatalogFiles(process.argv[2] || '.');
  for (const b of broken) console.error(`NOT VALID CODE: ${b.file} (${b.error})`);
  if (broken.length) process.exit(1);
  console.log('Every catalogue file is valid code.');
}
