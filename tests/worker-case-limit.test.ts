import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { caseLimitMs } from '../apps/worker/src/case-limit.ts';

// The time a case may take before the worker records it as timed out.
describe('time limit of one case', () => {
  const settings = {} as any;

  it('uses the 30-second default for an ordinary case, whatever budget the case declares', () => {
    assert.equal(caseLimitMs(settings, { test_type: 'integration', timeout_seconds: 120 }), 30_000);
  });

  it('lets a load case that declares a duration use its own, longer budget', () => {
    const soak = { test_type: 'performance', timeout_seconds: 120, validation_rules: { duration_seconds: 60 } };
    assert.equal(caseLimitMs(settings, soak), 120_000);
  });

  it('gives a soak its declared duration plus 30 seconds when the case names no longer budget', () => {
    const soak = { test_type: 'performance', validation_rules: { duration_seconds: 60 } };
    assert.equal(caseLimitMs(settings, soak), 90_000);
  });

  it('does not shorten a limit the owner set for the type', () => {
    const tuned = { test_type_timeout_seconds: { performance: 300 } } as any;
    const soak = { test_type: 'performance', timeout_seconds: 120, validation_rules: { duration_seconds: 60 } };
    assert.equal(caseLimitMs(tuned, soak), 300_000);
  });

  it('lets a case whose polls wait longer than the limit use those waits, or its own longer budget', () => {
    const poll = (ms: number) => ({ action: 'request', poll: { timeout_ms: ms } });
    const tuned = { test_type_timeout_seconds: { api: 180 } } as any;
    assert.equal(caseLimitMs(tuned, { test_type: 'api', steps: [poll(1_020_000)] }), 1_050_000);
    assert.equal(caseLimitMs(tuned, { test_type: 'api', timeout_seconds: 1200, steps: [poll(1_020_000)] }), 1_200_000);
    assert.equal(caseLimitMs(tuned, { test_type: 'api', steps: [poll(100_000), poll(100_000)] }), 230_000, 'the waits add up');
    assert.equal(caseLimitMs(tuned, { test_type: 'api', timeout_seconds: 1200, steps: [poll(60_000)] }), 180_000, 'a short poll keeps the limit');
    assert.equal(caseLimitMs(tuned, { test_type: 'api', steps: [poll(5 * 3_600_000)] }), 1_830_000, 'waits count up to 30 minutes');
  });

  it('keeps the default for a load case that only counts requests', () => {
    assert.equal(caseLimitMs(settings, { test_type: 'performance', timeout_seconds: 120, validation_rules: { requests: 30 } }), 30_000);
  });
});
