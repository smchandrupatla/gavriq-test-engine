/**
 * Check that a replacement the fixer agent proposes is exactly one well-formed object literal before it is written
 * into a catalogue file. Without this check, an answer that wrapped the literal in prose (a stray code fence, an
 * explanation, a second object) was cut from its first "{" to its last "}", written into the file, and merged: the
 * 2026-12-20 PR #140 put two such answers into the generated-page table in sandbench-e2e-gui-cases.ts.
 */
import ts from 'typescript';

export type LiteralKind = 'case' | 'page-row';

/** An error sentence when the text is not acceptable, null when it is. */
export function checkCaseLiteral(text: string, kind: LiteralKind = 'case'): string | null {
  if (!text || !text.trim()) return 'the replacement is empty';
  if (/^\s*```|```\s*$/m.test(text)) return 'the replacement contains a markdown code fence';
  const source = ts.createSourceFile('replacement.ts', `(${text}\n)`, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const diagnostics = (source as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? [];
  if (diagnostics.length) return 'the replacement is not valid code';
  if (source.statements.length !== 1) return 'the replacement is more than one expression';
  const stmt = source.statements[0];
  if (!stmt || !ts.isExpressionStatement(stmt) || !ts.isParenthesizedExpression(stmt.expression) || !ts.isObjectLiteralExpression(stmt.expression.expression)) {
    return 'the replacement is not a single object literal';
  }
  const props = new Map<string, ts.ObjectLiteralElementLike>();
  for (const p of stmt.expression.expression.properties) {
    const name = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null;
    if (name) props.set(name, p);
  }
  const need = kind === 'page-row' ? ['code', 'path', 'name'] : ['key'];
  const missing = need.filter((n) => !props.has(n));
  if (missing.length) return `the replacement is missing ${missing.join(', ')}`;
  if (kind === 'page-row') {
    for (const n of need) {
      const p = props.get(n)!;
      if (!ts.isPropertyAssignment(p) || !ts.isStringLiteralLike(p.initializer)) return `${n} must be a plain string`;
    }
    if (props.size > 4) return 'a page row has only code, path, name and an optional publicPage';
  }
  return null;
}

/**
 * An error sentence when the whole text of a catalogue file is not valid code, null when it parses. Used before a
 * catalogue file is written, so a bad edit is refused instead of breaking the catalogue for every case in the file.
 */
export function checkCatalogFileText(text: string, fileName = 'catalogue.ts'): string | null {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, false, ts.ScriptKind.TS);
  const diagnostics = (source as unknown as { parseDiagnostics?: Array<{ start?: number; messageText: string | ts.DiagnosticMessageChain }> }).parseDiagnostics ?? [];
  const first = diagnostics[0];
  if (!first) return null;
  const line = typeof first.start === 'number' ? source.getLineAndCharacterOfPosition(first.start).line + 1 : 0;
  return `line ${line}: ${ts.flattenDiagnosticMessageText(first.messageText, ' ')}`;
}

/**
 * Put `after` in place of the one occurrence of `before` in a catalogue file's text.
 *
 * Never use text.replace(before, after) for this. In a replacement STRING, JavaScript gives "$'", "$&", "$`" and "$$" a
 * special meaning: "$'" pastes in everything that follows the match. A case that checks a value with a pattern ending
 * in "$" (for example matches: '^req-[0-9]+$') has exactly that pair of characters, so the rest of the file was pasted
 * into the middle of the case. Between 2026-12-20 and 2026-12-21 this broke three catalogue files (one grew from 4,300
 * to 7,700 lines) and the damage was merged in pull requests #169 to #177. Here the text is cut and joined instead, the
 * text to replace must be present exactly once, and the result must still be valid code or nothing is written.
 */
export function spliceCaseText(fileText: string, before: string, after: string): { text: string } | { error: string } {
  if (!before) return { error: 'there is no text to replace' };
  const at = fileText.indexOf(before);
  if (at < 0) return { error: 'the text to replace is not in the file' };
  if (fileText.indexOf(before, at + before.length) >= 0) return { error: 'the text to replace appears more than once in the file' };
  const already = checkCatalogFileText(fileText);
  if (already) return { error: `the file is already not valid code and must be repaired first (${already})` };
  const text = fileText.slice(0, at) + after + fileText.slice(at + before.length);
  const broken = checkCatalogFileText(text);
  if (broken) return { error: `the file would no longer be valid code (${broken})` };
  return { text };
}
