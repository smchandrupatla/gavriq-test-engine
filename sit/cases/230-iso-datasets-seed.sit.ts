/**
 * KAN-2582: ISO scenario pack 2, live against the deployed stack. `npm run iso:seed-datasets` (scripts/iso/seed-iso-datasets.mjs,
 * docs/operations/ISO-PACK.md) gives every imported ISO scheme a saved message definition and one validated dataset, as the
 * seeded ISO user. This case signs in as that user and checks a handful of what the pack created: each definition is
 * published and keeps its tags, its dataset holds the messages the pack stored, and sample messages made from its scheme pass
 * the product's own validation API (POST /api/v1/validate).
 *
 * It skips, and never fails, when the ISO user is not seeded (sign-in answers 401) or the pack has not been run on this stack.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertSeededDefinition, call, isoToken, savedDefinitions } from "../lib/iso-pack.ts";

const XSD_DEFINITION = /^ISO [a-z]{4}\.\d{3}\.\d{3}\.\d{2}$/;
const HOW = "run npm run iso:seed-user, then npm run iso:seed-datasets (development or demo stack only)";

test("ISO-DATA1 a handful of seeded ISO definitions are published, hold their tags and have a dataset with the stored messages", async (t) => {
  const token = await isoToken();
  if (!token) return t.skip(`ISO user is not seeded on this stack: ${HOW}`);
  const rows = (await savedDefinitions(token, XSD_DEFINITION)).slice(0, 5);
  if (!rows.length) return t.skip(`the ISO datasets pack has not been run on this stack: ${HOW}`);
  for (const row of rows) await assertSeededDefinition(token, row, "xml");
});

test("ISO-DATA2 a seeded ISO definition is never open without a session", async (t) => {
  const token = await isoToken();
  if (!token) return t.skip(`ISO user is not seeded on this stack: ${HOW}`);
  const [row] = await savedDefinitions(token, XSD_DEFINITION);
  if (!row) return t.skip(`the ISO datasets pack has not been run on this stack: ${HOW}`);
  const anonymous = await call("GET", `/api/v1/definitions/${encodeURIComponent(row.id)}`);
  assert.equal(anonymous.status, 401, "a definition is never open without a session");
});
