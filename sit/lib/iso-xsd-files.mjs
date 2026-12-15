// Which ISO 20022 message schemas a GUI case runs over: every *.xsd under the folders named in SBE_ISO_FILES
// (one or more, separated like PATH, searched recursively; default tests/fixtures/iso20022). Shared by the cases
// that run one test per message (74e, 74s). Two files with the same name in different folders are one message:
// the first folder wins, so list the official files before a mirror. SBE_ISO_SHARD=k/n keeps every n-th message
// (k = 1..n), so the full catalogue can be split over several runners.
import { existsSync, readdirSync, statSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** The folders to search. */
export function isoDirs() {
  return (process.env.SBE_ISO_FILES || join(here, "../../tests/fixtures/iso20022")).split(delimiter).filter(Boolean);
}

/** Every *.xsd below one folder, sorted. */
export function xsdFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? xsdFiles(path) : /\.xsd$/i.test(name) ? [path] : [];
  }).sort();
}

/** The files this runner covers: de-duplicated by file name, then this shard's share. */
export function isoFilesForShard() {
  const [k, n] = (process.env.SBE_ISO_SHARD || "1/1").split("/").map(Number);
  return isoDirs().flatMap(xsdFiles)
    .filter((file, index, all) => all.findIndex((other) => other.split("/").pop() === file.split("/").pop()) === index)
    .filter((_file, index) => index % n === k - 1);
}
