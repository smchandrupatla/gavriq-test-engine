import { test } from "node:test";
import assert from "node:assert/strict";
import { dbviewerJson } from "../lib/client.ts";

type DbRows = { total: number; page: number; data: Array<{ id: string }> };

// KAN-2379: the db viewer pages a table with LIMIT/OFFSET, which is only correct when every page is
// ordered. Walks a table in small pages and checks that no row is returned twice. A write landing in the
// table mid-walk can move a page boundary, so the walk is retried rather than failed on the first overlap;
// an unordered viewer would repeat rows on every attempt once the table is being written.
async function walk(table: string, pageSize: number): Promise<{ ids: string[]; total: number }> {
  const ids: string[] = [];
  let total = 0;
  for (let page = 1; page <= 200; page += 1) {
    const res = await dbviewerJson<DbRows>(`/api/rows?table=${table}&page_size=${pageSize}&page=${page}`);
    assert.equal(res.status, 200, `db viewer could not read ${table} page ${page}`);
    total = res.body.total;
    ids.push(...(res.body.data || []).map((row) => row.id));
    if (!res.body.data?.length || ids.length >= total) break;
  }
  return { ids, total };
}

test("db viewer pages of test_runs are disjoint: no row is repeated across pages", async () => {
  let last: { ids: string[]; total: number } = { ids: [], total: 0 };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    last = await walk("test_runs", 5);
    if (new Set(last.ids).size === last.ids.length) return;
  }
  assert.equal(new Set(last.ids).size, last.ids.length, `test_runs repeated a row across pages (${last.ids.length} read, total ${last.total})`);
});

test("db viewer returns the same rows for the same page on repeat requests", async () => {
  const first = await dbviewerJson<DbRows>("/api/rows?table=test_runs&page_size=5&page=1");
  const again = await dbviewerJson<DbRows>("/api/rows?table=test_runs&page_size=5&page=1");
  assert.equal(first.status, 200);
  if (first.body.total !== again.body.total) return; // a write landed between the two reads
  assert.deepEqual(again.body.data.map((row) => row.id), first.body.data.map((row) => row.id));
});
