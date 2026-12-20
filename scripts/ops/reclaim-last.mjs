// Where the loops read "how much room does Docker have left" from. The engine's own reclaim routine (scripts/ops/docker-reclaim.mjs) writes
// logs/docker-reclaim/last.json in this repo. Sand Bench's routine writes the same file in its own checkout. The loops read whichever of the
// two was written most recently, so they keep working while only one of the routines is running, and when both are, they use the fresher one.
// Used by scripts/fix-case-loop.mjs, scripts/quality-loop.mjs and scripts/regression-sweep.mjs.
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

/** The newest existing last.json among this repo's and Sand Bench's; this repo's path when neither exists yet. */
export function reclaimLastPath(root) {
  const own = path.resolve(root, "logs", "docker-reclaim", "last.json");
  const sibling = path.resolve(root, "..", "sand-bench-enterprise", "logs", "docker-reclaim", "last.json");
  const mtime = (p) => { try { return statSync(p).mtimeMs; } catch { return -1; } };
  return mtime(sibling) > mtime(own) ? sibling : own;
}

/** Free room inside Docker's disk file, in GB, from the last reclaim run (the file's size minus what Docker uses); Infinity when unknown. */
export function dockerRoomGb(root) {
  try {
    const r = JSON.parse(readFileSync(reclaimLastPath(root), "utf8"));
    const used = (r.after?.length ? r.after : r.before || []).reduce((n, x) => n + (x.bytes || 0), 0);
    return r.diskFileBytes && used ? (r.diskFileBytes - used) / 1e9 : Infinity;
  } catch { return Infinity; }
}
