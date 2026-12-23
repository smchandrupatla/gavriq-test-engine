/**
 * The status a finished run reports, from the statuses of the cases it ran.
 * Any case that did not pass or skip fails the run. A run in which nothing passed but something
 * skipped is "skipped", not "passed": a case that skips (a known defect, a missing setting) has not
 * been checked, and calling its run a pass hid that from the console while the case itself stayed
 * on the skipped counter.
 */
export function runOutcome(statuses: Iterable<string>): 'passed' | 'failed' | 'skipped' {
  let passed = false, skipped = false;
  for (const s of statuses) {
    if (s === 'passed') passed = true;
    else if (s === 'skipped') skipped = true;
    else return 'failed';
  }
  return !passed && skipped ? 'skipped' : 'passed';
}
