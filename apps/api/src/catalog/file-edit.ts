/**
 * Writes to catalogue files, one at a time per file.
 *
 * Applying a fix reads a catalogue file, changes one case and writes the file back. Two fixes to cases in the same
 * file at the same moment both started from the old text, so one was lost while still marked applied. Only the engine
 * writes these files (compose runs one test-engine container), so a queue per path inside the process is enough.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { spliceCaseText } from './literal-check.js';

const tails = new Map<string, Promise<void>>();

/** Run fn once every earlier fn for the same file has finished. */
export function withFileLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const run = (tails.get(file) ?? Promise.resolve()).then(fn);
  const tail = run.then(() => {}, () => {});
  tails.set(file, tail);
  void tail.then(() => { if (tails.get(file) === tail) tails.delete(file); });
  return run;
}

/**
 * Put `to` in place of `from` in a catalogue file, then run `commit` (the database record of the change). If commit
 * throws, the file is put back as it was and the error is passed on, so a change is never on disk without its record.
 * Returns why the change cannot be made, or null once it is written and committed.
 */
export function editCatalogFile(file: string, from: string, to: string, commit: () => Promise<unknown>): Promise<string | null> {
  return withFileLock(file, async () => {
    const text = readFileSync(file, 'utf8');
    const spliced = spliceCaseText(text, from, to);
    if ('error' in spliced) return spliced.error;
    writeFileSync(file, spliced.text, 'utf8');
    try {
      await commit();
    } catch (err) {
      writeFileSync(file, text, 'utf8');
      throw err;
    }
    return null;
  });
}
