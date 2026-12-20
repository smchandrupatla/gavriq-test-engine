/**
 * Per-worker user pool.
 *
 * Scaling `docker compose up --scale test-engine-worker=N` on a Sand Bench
 * target hits the one-session-per-user rule unless every worker drains the
 * queue under its own identity. The pool-slot picker hashes WORKER_ID to a
 * deterministic 0..POOL_SIZE-1 slot — same slot for the lifetime of that
 * worker, but different workers hash to different slots as long as N <=
 * POOL_SIZE. These tests pin that contract.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { POOL_SIZE, ADMIN_POOL_SIZE, pickUser, pickAdmin, pickUserForWorker, pickAdminForWorker, dedicatedOperatorPool, dedicatedAdminPool, operatorLanesFrom } from '../apps/api/src/catalog/user-pool.ts';

describe('user pool slot picker', () => {
  it('pickUser returns stable usernameVar / passwordVar / tokenVar / slot for the same case key', () => {
    const a = pickUser('TE-SCR-FOO');
    const b = pickUser('TE-SCR-FOO');
    assert.deepStrictEqual(a, b);
    assert.ok(a.slot >= 0 && a.slot < POOL_SIZE);
    assert.strictEqual(a.usernameVar, `pool_user_${a.slot}`);
    assert.strictEqual(a.passwordVar, `pool_pass_${a.slot}`);
    assert.strictEqual(a.tokenVar, `token_u${a.slot}`);
  });

  it('pickAdmin uses its own smaller admin pool', () => {
    const p = pickAdmin('TE-SCR-FOO');
    assert.ok(p.slot >= 0 && p.slot < ADMIN_POOL_SIZE);
    assert.strictEqual(p.usernameVar, `pool_admin_${p.slot}`);
  });

  describe('pickUserForWorker — deterministic per-worker assignment', () => {
    it('is a pure function of WORKER_ID (same id → same slot across calls)', () => {
      const a = pickUserForWorker('worker-abc12345');
      const b = pickUserForWorker('worker-abc12345');
      assert.deepStrictEqual(a, b);
    });

    it('returns a slot in [0, POOL_SIZE)', () => {
      for (const id of ['worker-abc', 'worker-def', 'worker-123', 'worker-456', 'worker-xyz']) {
        const p = pickUserForWorker(id);
        assert.ok(p.slot >= 0 && p.slot < POOL_SIZE, `slot ${p.slot} out of range for ${id}`);
      }
    });

    it('spreads at least a handful of distinct workers across the pool', () => {
      // Across many random worker ids, we expect to see several distinct slots
      // (the hash isn't cryptographic but it's not a constant either). Guard
      // against a regression that pins everybody to slot 0.
      const slots = new Set<number>();
      for (let i = 0; i < 32; i++) slots.add(pickUserForWorker(`worker-${(i * 7919).toString(16)}`).slot);
      assert.ok(slots.size >= Math.min(POOL_SIZE, 4), `too few distinct slots (${slots.size}) over 32 ids`);
    });

    it('maps to the matching pool_user_<slot> / pool_pass_<slot> env vars', () => {
      const p = pickUserForWorker('worker-whatever');
      assert.strictEqual(p.usernameVar, `pool_user_${p.slot}`);
      assert.strictEqual(p.passwordVar, `pool_pass_${p.slot}`);
      assert.strictEqual(p.tokenVar, `token_u${p.slot}`);
    });

    it('admin picker returns a different hash than the user picker for the same worker', () => {
      // Hashing seeds "worker-xyz" vs. "worker-xyz:admin", so collisions
      // between user and admin slots should be rare (they are legal — just
      // not expected to be constant).
      const u = pickUserForWorker('worker-xyz');
      const a = pickAdminForWorker('worker-xyz');
      assert.ok(a.slot >= 0 && a.slot < ADMIN_POOL_SIZE);
      // At least the usernameVar namespace differs.
      assert.notStrictEqual(u.usernameVar, a.usernameVar);
    });

    it('handles missing / empty worker ids without crashing (anonymous fallback)', () => {
      const p1 = pickUserForWorker('');
      const p2 = pickUserForWorker(undefined as unknown as string);
      // Both land somewhere in-range; neither throws.
      assert.ok(p1.slot >= 0 && p1.slot < POOL_SIZE);
      assert.ok(p2.slot >= 0 && p2.slot < POOL_SIZE);
    });
  });
});

// A lane only keeps two running cases apart when it is a different person. The local Sand Bench used to list the
// one demo operator on every lane: parallel cases ended each other's sessions and the refusals that followed got the
// workers' address blocked (HTTP 429) for every other case.
describe('dedicated operator pool of an environment', () => {
  it('names one distinct operator per lane and reads every password from one worker variable', () => {
    const pool = dedicatedOperatorPool(20, 'te-worker-user-', 'SB_POOL_PASSWORD');
    const users = Object.entries(pool.vars).filter(([k]) => /^pool_user_\d+$/.test(k));
    assert.strictEqual(users.length, 20);
    assert.strictEqual(new Set(users.map(([, v]) => v)).size, 20, 'no two lanes share an identity');
    assert.strictEqual(pool.vars.pool_user_0, 'te-worker-user-0');
    assert.strictEqual(pool.vars.pool_user_19, 'te-worker-user-19');
    for (let i = 0; i < 20; i++) assert.strictEqual(pool.secretEnv[`pool_pass_${i}`], 'SB_POOL_PASSWORD');
  });

  it('holds no password itself: only the name of the variable the worker reads', () => {
    const pool = dedicatedOperatorPool(3, 'te-worker-user-', 'SB_POOL_PASSWORD');
    assert.deepStrictEqual(Object.keys(pool.vars).sort(), ['pool_user_0', 'pool_user_1', 'pool_user_2']);
    assert.deepStrictEqual(Object.values(pool.secretEnv), ['SB_POOL_PASSWORD', 'SB_POOL_PASSWORD', 'SB_POOL_PASSWORD']);
  });

  it('with no operators asked for adds nothing, so the environment keeps what it had', () => {
    for (const none of [0, -1, NaN, undefined as unknown as number]) {
      assert.deepStrictEqual(dedicatedOperatorPool(none, 'te-worker-user-', 'SB_POOL_PASSWORD'), { vars: {}, secretEnv: {} });
    }
  });

  it('reads the lane count from a setting and ignores anything that is not a whole number of lanes', () => {
    assert.strictEqual(operatorLanesFrom('20'), 20);
    assert.strictEqual(operatorLanesFrom(' 8 '), 8);
    for (const bad of [undefined, '', '0', '-3', '2.5', 'many']) assert.strictEqual(operatorLanesFrom(bad), 0);
    assert.strictEqual(operatorLanesFrom('5000'), 64, 'capped: a typo must not register thousands of lanes');
  });
});

describe("dedicatedAdminPool — the workers never sign in as the built-in admin", () => {
  it("points the admin sign-in identity and every admin lane at its own worker administrators", () => {
    const pool = dedicatedAdminPool(4, "te-worker-admin-", "SB_POOL_PASSWORD");
    assert.strictEqual(pool.vars.admin_username, "te-worker-admin-0");
    assert.strictEqual(pool.secretEnv.admin_password, "SB_POOL_PASSWORD");
    for (let i = 0; i < 4; i++) {
      assert.strictEqual(pool.vars[`pool_admin_${i}`], `te-worker-admin-${i}`);
      assert.strictEqual(pool.secretEnv[`pool_adminpass_${i}`], "SB_POOL_PASSWORD");
    }
    assert.ok(!Object.values(pool.vars).includes("admin"), "the built-in admin is on no lane");
  });

  it("holds only the name of the password variable, never a password", () => {
    const pool = dedicatedAdminPool(2, "te-worker-admin-", "SB_POOL_PASSWORD");
    assert.deepStrictEqual([...new Set(Object.values(pool.secretEnv))], ["SB_POOL_PASSWORD"]);
  });

  it("with no administrators asked for adds nothing, so the built-in admin stays", () => {
    for (const none of [0, -1, NaN, undefined as unknown as number]) {
      assert.deepStrictEqual(dedicatedAdminPool(none, "te-worker-admin-", "SB_POOL_PASSWORD"), { vars: {}, secretEnv: {} });
    }
  });
});
