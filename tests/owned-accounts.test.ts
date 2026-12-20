/**
 * The browser runner may choose a new password only for accounts made for the workers.
 * Proves the built-in admin, the demo operator and a person's account are never touched
 * (2026-12-15: the runner changed the built-in admin's password and locked its owner out).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { workerMayChangePasswordOf, passwordChangeRefusal } from '../apps/worker/src/runners/owned-accounts.ts';

describe('workerMayChangePasswordOf', () => {
  it('allows the accounts created for the workers', () => {
    for (const name of ['te-worker-user-0', 'te-worker-user-19', 'te-worker-admin-3', ' TE-Worker-Admin-1 ']) {
      assert.strictEqual(workerMayChangePasswordOf(name), true, name);
    }
  });

  it('refuses the built-in admin, the demo operator and anyone else', () => {
    for (const name of ['admin', 'analyst', 'jane.doe', 'te-worker-admin', 'te-worker-admin-x', 'te-worker-user-1; admin', '', undefined as unknown as string]) {
      assert.strictEqual(workerMayChangePasswordOf(name), false, String(name));
    }
  });

  it('says which account was left alone and why', () => {
    const text = passwordChangeRefusal('admin');
    assert.match(text, /'admin'/);
    assert.match(text, /never the built-in administrator/);
  });
});
