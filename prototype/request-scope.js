// One request lifetime per mounted panel. Dispose aborts transport and rejects
// late results before callers can touch detached DOM or start follow-up work.
export function createRequestScope(defaultTimeout = 30000) {
  const controller = new AbortController();
  return {
    get signal() { return controller.signal; },
    check() { controller.signal.throwIfAborted(); },
    async run(task, {signal, timeout = defaultTimeout} = {}) {
      const combined = AbortSignal.any([controller.signal, ...(signal ? [signal] : []), AbortSignal.timeout(timeout)]);
      combined.throwIfAborted();
      const value = await task(combined);
      combined.throwIfAborted();
      return value;
    },
    close(reason) { controller.abort(reason); },
  };
}
