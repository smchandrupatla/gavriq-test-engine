/**
 * KAN-2583: ISO scenario pack 3, live against the deployed stack. `npm run iso:convert-schemes` (scripts/iso/convert-iso-schemes.mjs,
 * docs/operations/ISO-PACK.md) converts a chosen set of imported ISO messages into JSON schemes and flat-file schemes with the
 * product's own converter, imports them, and repeats the definition and dataset step. This case signs in as the ISO user and
 * checks that converted schemes are in Scheme definitions as converted schemes and that a few of their definitions and datasets
 * are in the same state as pack 2's.
 *
 * It skips, and never fails, when the ISO user is not seeded or the pack has not been run on this stack.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertSeededDefinition, call, isoToken, savedDefinitions } from "../lib/iso-pack.ts";

const JSON_SCHEME = /^ISO [a-z]{4}\.\d{3}\.\d{3}\.\d{2} \(JSON scheme\)$/;
const FLAT_SCHEME = /^ISO [a-z]{4}\.\d{3}\.\d{3}\.\d{2} \(flat-file scheme\)$/;
const HOW = "run npm run iso:seed-user, npm run iso:seed-datasets, then npm run iso:convert-schemes (development or demo stack only)";

test("ISO-CONV1 converted JSON and flat-file schemes are listed as converted schemes, with their tags", async (t) => {
  const token = await isoToken();
  if (!token) return t.skip(`ISO user is not seeded on this stack: ${HOW}`);
  const list = await call("GET", "/api/v1/catalog/designer-types?view=summary", token);
  assert.equal(list.status, 200);
  const converted = ((list.json.data ?? []) as Array<{ via?: string; desc?: string; fieldCount: number; format: string }>).filter((row) => row.via === "convert" && /^ISO .+ \((JSON|flat-file) scheme\)$/.test(String(row.desc)));
  if (!converted.length) return t.skip(`the ISO conversion pack has not been run on this stack: ${HOW}`);
  for (const row of converted.slice(0, 6)) {
    assert.ok(row.fieldCount > 0, `${row.desc} has tags`);
    assert.ok(["json", "flat"].includes(row.format), `${row.desc}: format ${row.format}`);
  }
});

test("ISO-CONV2 a handful of converted schemes have a published definition and a dataset whose sample messages validate", async (t) => {
  const token = await isoToken();
  if (!token) return t.skip(`ISO user is not seeded on this stack: ${HOW}`);
  const rows = [...(await savedDefinitions(token, JSON_SCHEME)).slice(0, 3), ...(await savedDefinitions(token, FLAT_SCHEME)).slice(0, 2)];
  if (!rows.length) return t.skip(`the ISO conversion pack has not been run on this stack: ${HOW}`);
  for (const row of rows) await assertSeededDefinition(token, row, "json");
});
