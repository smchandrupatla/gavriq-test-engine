// Type declarations for business-cases.mjs. Sand Bench's project-wide `declare module "*.mjs"`
// (sit/lib/mjs-modules.d.ts) types every .mjs import as `any`, which is enough for most SIT
// helpers but silently defeats noImplicitAny for the `journey(name, body, t)` callers in
// sit/cases/105-109: body's own `(step, sess) => {...}` parameters have nothing to infer from
// an `any`-typed `journey`, so tsc flags every one of them (TS7006). A real, specific
// declaration file alongside the .mjs module (Node16/NodeNext module resolution looks for
// `<name>.d.mts` next to `<name>.mjs` before falling back to the `*.mjs` wildcard) restores real
// parameter types for every caller at once, with no behavioral change -- the .mjs source itself
// is untouched.
// flow.mjs has no companion declaration file of its own yet (it is typed `any` via the
// project-wide `declare module "*.mjs"` wildcard everywhere else); `sharedBrowser()`'s session
// object is a thin wrapper (go/find/click/type/exec/...) over the raw WebDriver session, so a
// loose structural stand-in is enough here without taking on typing the whole of flow.mjs.
type Session = Record<string, any>;

/** A single named journey step: records `label` as the "current" step for the journey's own
 *  error-prefixing, runs `fn`, and screenshots-then-rethrows on failure. Generic so each call
 *  site keeps its own `fn`'s actual return type (an `importCustomScheme()` outcome, a created
 *  rule's body, ...) instead of widening every step's result to `unknown`. */
export type JourneyStep = <T>(label: string, fn: () => Promise<T>) => Promise<T>;

export function journeyRunner(
  browser: unknown,
  saveShot: unknown
): (name: string, body: (step: JourneyStep, sess: Session) => Promise<void>, t: { skip(reason?: string): void }) => Promise<void>;

export function importCustomScheme(
  sess: Session,
  browser: unknown,
  opts: { root: string; fields: Array<{ name: string; type?: string; required?: boolean }> }
): Promise<{ stored: boolean; text: string; fieldCount: number }>;

export function flatXsd(root: string, fields: Array<{ name: string; type?: string; required?: boolean }>): string;

export function loginAs(username: string, password: string): Promise<{ status: number; token?: string; body: unknown }>;

export function apiAs(
  token: string,
  path: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string }
): Promise<{ status: number; body: any }>;

export function secondActor(
  adminToken: string,
  tag: string
): Promise<{ tenantId: string; userId: string; username: string; token: string; cleanup(): Promise<void> }>;

// Matches ruleCanvas.ts's compileCanvas() -- the real shape /api/v1/rules/canvas/simulate
// returns (res.body.data), loosened to just the fields these SIT cases actually read.
// compileCanvas() only returns a null `simulation` when called with no payload at all; this
// helper's own `payload` parameter is required, so every caller here always gets a non-null one.
export function canvasSimulate(
  name: string,
  nodes: unknown,
  payload: Record<string, unknown>
): Promise<{ simulation: { fired: boolean }; condition: unknown }>;

export function stageAndPromote(ruleId: string, checkerToken: string, reason: string): Promise<{ status: number; body: any }>;

export const apiJson: (path: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ status: number; body: any }>;
