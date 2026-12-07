/**
 * What a worker tells the engine when a job it claimed throws before it could finish.
 * Without this the execution stays "running" (the worker keeps heartbeating, so the
 * engine does not see it as lost), and because SIT executions run one at a time on an
 * environment, one such execution holds up every SIT execution queued behind it.
 */
export function failedJobCompletion(err: unknown): { status: 'error'; metadata: { runner_error: string } } {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const message = raw.trim() === '' || raw.trim() === '{}' ? 'the worker could not finish the job (the engine answered without details)' : raw;
  return { status: 'error', metadata: { runner_error: message.slice(0, 500) } };
}
