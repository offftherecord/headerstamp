// Runs user regexes in a Worker with a timeout, so a catastrophically
// backtracking pattern can't freeze the extension's pages.
// Resolves to an array of true / false / null (null = timed out or failed).
export function matchRegexes(regexes, url, timeoutMs = 300) {
  if (!regexes.length) return Promise.resolve([]);
  const unknown = () => regexes.map(() => null);
  return new Promise((resolve) => {
    let worker;
    try {
      worker = new Worker(new URL("./match-worker.js", import.meta.url), { type: "module" });
    } catch {
      resolve(unknown());
      return;
    }
    const finish = (result) => {
      clearTimeout(timer);
      worker.terminate();
      resolve(result);
    };
    const timer = setTimeout(() => finish(unknown()), timeoutMs);
    worker.onmessage = (e) => finish(e.data);
    worker.onerror = () => finish(unknown());
    worker.postMessage({ regexes, url });
  });
}
