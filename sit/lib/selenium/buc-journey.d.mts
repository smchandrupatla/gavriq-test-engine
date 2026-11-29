// Type declarations for buc-journey.mjs -- see business-cases.d.mts's header comment for why
// this companion file exists (restores real parameter types for sit/cases/110-114's
// `journey("j1", async (step) => {...})` callers instead of the project-wide `*.mjs` wildcard's
// blanket `any`, with no change to the .mjs source itself).
type Session = Record<string, any>;

/** A single named journey step; generic so each call site keeps its own `fn`'s actual return
 *  type instead of widening every step's result to `unknown` (mirrors business-cases.d.mts's
 *  JourneyStep). */
export type JourneyStep = <T>(label: string, fn: () => Promise<T>) => Promise<T>;

export function signInAs(sess: Session, creds: { username: string; password: string }): Promise<void>;

export function openAs(sess: Session, path: string): Promise<void>;

export function clearStrayDraftBanner(sess: Session): Promise<boolean>;

export function makeJourney(
  browser: unknown,
  prefix: string
): (name: string, body: (step: JourneyStep) => Promise<void>, t: { skip(reason?: string): void }) => Promise<void>;
