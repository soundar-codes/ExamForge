/* Isolated Web Worker for JavaScript sample execution (no DOM, no cookies, no network) */
self.fetch = undefined;
self.XMLHttpRequest = undefined;
self.WebSocket = undefined;
self.EventSource = undefined;
self.importScripts = undefined;

self.onmessage = function (e) {
  const { id, code, stdin } = e.data || {};
  const stdout = [];
  const stderr = [];
  const start = performance.now();

  const consoleShim = {
    log: (...args) => stdout.push(args.map((a) => (typeof a === "object" ? JSON.stringify(a) : String(a))).join(" ")),
    error: (...args) => stderr.push(args.map(String).join(" ")),
    warn: (...args) => stderr.push(args.map(String).join(" ")),
  };

  const fsShim = {
    readFileSync: () => String(stdin ?? ""),
  };
  const requireShim = (mod) => {
    if (mod === "fs") return fsShim;
    throw new Error(`Module '${mod}' is not available in browser sandbox.`);
  };

  try {
    const fn = new Function("console", "require", "process", String(code ?? ""));
    fn(consoleShim, requireShim, {
      stdin: { fd: 0 },
      stdout: { write: (s) => stdout.push(String(s).replace(/\n$/, "")) },
      exit: () => {},
    });
    self.postMessage({
      id,
      ok: true,
      stdout: stdout.join("\n").slice(0, 65536),
      stderr: stderr.join("\n").slice(0, 16384),
      runtimeMs: Math.max(1, Math.round(performance.now() - start)),
    });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      stdout: stdout.join("\n").slice(0, 65536),
      stderr: (err && err.stack ? String(err.stack) : String(err)).slice(0, 16384),
      runtimeMs: Math.max(1, Math.round(performance.now() - start)),
    });
  }
};
