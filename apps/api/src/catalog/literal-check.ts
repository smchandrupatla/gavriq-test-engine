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
