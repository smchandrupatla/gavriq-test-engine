import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";
import { must } from "../lib/must.ts";

// KAN-2531 (part of KAN-2525): a version number is stored when the change is saved, so it is
// permanent. Live proof on one asset type (a dataset): create it, rename it four times, then read
// the Versions list through the real API. The numbers must run 1..5 with no gap or repeat, exactly
// one version is Current, and deleting a middle version leaves every other number as it was.
// Not covered here: more than 200 changes (an integration test, tests/integration-asset-versions.test.ts,
// proves the permanent numbering against a real database; 200 renames over HTTP would be slow).

type Dataset = { id: string; etag: string; name: string };
type Version = { id: string; versionNumber: number; isCurrent: boolean; versionNumberApproximate: boolean; restorable?: boolean };

test("a dataset's versions are numbered 1..5 as stored, one is Current, and deleting v3 keeps the others' numbers", async () => {
  const created = await apiJson<Dataset>("/api/v1/datasets", { method: "POST", body: JSON.stringify({ name: correlationId("SIT-VER") }) });
  assert.ok([200, 201].includes(created.status), "dataset created");
  const id = created.body.id;
  let etag = created.body.etag;
  try {
    for (let i = 1; i <= 4; i += 1) {
      const patched = await apiJson<Dataset>(`/api/v1/datasets/${id}`, { method: "PATCH", headers: { "if-match": etag }, body: JSON.stringify({ name: correlationId(`SIT-VER-r${i}`) }) });
      assert.equal(patched.status, 200, `rename ${i}`);
      etag = patched.body.etag;
    }
    const list = await apiJson<{ data: Version[] }>(`/api/v1/datasets/${id}/versions`);
    assert.equal(list.status, 200);
    const versions = [...list.body.data].sort((a, b) => a.versionNumber - b.versionNumber);
    assert.deepEqual(versions.map((v) => v.versionNumber), [1, 2, 3, 4, 5], "numbers run 1..5 with no gap or repeat");
    assert.equal(versions.filter((v) => v.isCurrent).length, 1, "exactly one version is Current");
    assert.equal(versions.at(-1)?.isCurrent, true, "the newest is Current");
    assert.ok(versions.every((v) => v.versionNumberApproximate === false), "stored numbers are never approximate");

    const third = must(versions[2], "the third version");
    const removed = await apiJson(`/api/v1/datasets/${id}/versions/${third.id}`, { method: "DELETE" });
    assert.equal(removed.status, 200, "version deleted");
    const after = await apiJson<{ data: Version[] }>(`/api/v1/datasets/${id}/versions`);
    assert.deepEqual([...after.body.data].map((v) => v.versionNumber).sort((a, b) => a - b), [1, 2, 4, 5], "deleting v3 leaves v1, v2, v4 and v5 unchanged");
  } finally {
    const current = await apiJson<Dataset>(`/api/v1/datasets/${id}`);
    if (current.status === 200) await apiJson(`/api/v1/datasets/${id}`, { method: "DELETE", headers: { "if-match": current.body.etag } });
  }
});
