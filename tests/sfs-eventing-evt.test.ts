/**
 * EVT (26 Dec 2026): the SFS event framework is built, so its cases run against the built routes and the desks'
 * receiving routes, and the test data no longer trips the tenant's velocity rule.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SFS_CASES } from '../apps/api/src/catalog/sfs-cases.ts';
import { cleanPayment } from '../apps/api/src/catalog/sfs-kit.ts';

const evt = SFS_CASES.filter((c) => c.suiteKey === 'sfs-event-framework');
const urls = (c: (typeof SFS_CASES)[number]) => ((c.steps || []) as Array<Record<string, any>>).map((s) => String(s.url || ''));

describe('SFS event framework cases (EVT)', () => {
  it('runs every built event case and keeps specified only what has not run', () => {
    assert.equal(evt.length, 12);
    const specified = evt.filter((c) => c.specifiedOnly).map((c) => c.key);
    assert.deepEqual(specified, ['SFS-EVT-TENANT-ISOLATION']);
  });

  it('calls no planned route that SFS or the desks never built', () => {
    for (const c of SFS_CASES) for (const u of urls(c)) {
      assert.doesNotMatch(u, /\/v1\/event-replays|\/api\/received|\/api\/webhooks\/received|\/api\/ledger|\/api\/queues\/|\/api\/uploads/, `${c.key}: ${u}`);
    }
  });

  it('reads the feed in its built form: data and next_cursor, wire attribute names', () => {
    const text = JSON.stringify(evt);
    assert.doesNotMatch(text, /"path":"items\.0\.data_hash"|tenant_id":"northbridge-uk","subject/);
    assert.match(text, /next_cursor/);
  });

  it('gives each case run its own creditor account, so the velocity rule (5 an hour per creditor) never fires', () => {
    const p = cleanPayment('TE-X');
    assert.match(p.creditorAccount, /\{\{rand\}\}/);
    assert.equal(p.creditorName, 'Lumora Freight GmbH');
  });

  it('runs MQ intake end to end through the MQ desk\'s built send route', () => {
    const mq = SFS_CASES.find((c) => c.key === 'SFS-INTAKE-MQ-PAYMENT-SCREENED')!;
    assert.ok(!mq.specifiedOnly);
    assert.ok(urls(mq).includes('{{mqPortal}}/app/sfs/send'));
  });
});
