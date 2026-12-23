/**
 * Runs a job in one tab only. Alerts and paper-trading triggers must not fire twice because the app is open
 * twice. When the leading tab closes, the browser hands the lock to the next one.
 */
export function whileLeader(name: string, start: () => () => void): () => void {
  if (!navigator.locks) return start();
  const abort = new AbortController();
  let release = () => {};
  let stop = () => {};
  void navigator.locks
    .request(name, { signal: abort.signal }, () => {
      stop = start();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    })
    .catch(() => {});
  return () => {
    abort.abort();
    stop();
    release();
  };
}
