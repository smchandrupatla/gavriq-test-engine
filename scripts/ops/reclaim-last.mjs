// Where the loops read "how much room does Docker have left" from. The engine's own reclaim routine (scripts/ops/docker-reclaim.mjs) writes
// logs/docker-reclaim/last.json in this repo. Sand Bench's routine writes the same file in its own checkout. The loops read the newest file that
// CARRIES figures: a run that stepped aside (another reclaim was working, a build was in flight) writes an empty result, and Sand Bench's routine
// does that too, so the newest file by time alone can be an empty one and would leave the loops blind to a full disk.
// Used by scripts/fix-case-loop.mjs, scripts/quality-loop.mjs and scripts/regression-sweep.mjs.
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

const mtime = (p) => { try { return statSync(p).mtimeMs; } catch { return -1; } };
const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
/** True when a last.json holds the size of what Docker uses (a run that measured something). */
export const carriesFigures = (r) => !!r && r.status !== "skipped" && (r.after?.length > 0 || r.before?.length > 0);

/** The newest last.json that carries figures among this repo's and Sand Bench's; failing that the newest that exists; failing that this repo's path. */
export function reclaimLastPath(root, siblingRoot = path.resolve(root, "..", "sand-bench-enterprise")) {
  const own = path.resolve(root, "logs", "docker-reclaim", "last.json");
  const sibling = path.resolve(siblingRoot, "logs", "docker-reclaim", "last.json");
  const existing = [own, sibling].filter((p) => mtime(p) >= 0).sort((a, b) => mtime(b) - mtime(a));
  return existing.find((p) => carriesFigures(readJson(p))) ?? existing[0] ?? own;
}

/** Free room inside Docker's disk file, in GB, from the last reclaim run (the file's size minus what Docker uses); Infinity when unknown. */
export function dockerRoomGb(root, siblingRoot) {
  const r = readJson(reclaimLastPath(root, siblingRoot));
  if (!r) return Infinity;
  const used = (r.after?.length ? r.after : r.before || []).reduce((n, x) => n + (x.bytes || 0), 0);
  return r.diskFileBytes && used ? (r.diskFileBytes - used) / 1e9 : Infinity;
}
