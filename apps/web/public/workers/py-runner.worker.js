/* Isolated Web Worker for Python 3 sample execution via Pyodide */
let pyodidePromise = null;

async function getPyodide() {
  if (!pyodidePromise) {
    importScripts("https://cdn.jsdelivr.net/pyodide/v0.27.4/full/pyodide.js");
    pyodidePromise = loadPyodide({
      indexURL: "https://cdn.jsdelivr.net/pyodide/v0.27.4/full/",
    });
  }
  return pyodidePromise;
}

self.onmessage = async function (e) {
  const { id, code, stdin } = e.data || {};
  const start = performance.now();
  try {
    const pyodide = await getPyodide();
    pyodide.globals.set("__exam_stdin", String(stdin ?? ""));
    pyodide.globals.set("__exam_code", String(code ?? ""));
    const resJson = await pyodide.runPythonAsync(`
import sys, io, traceback, json
_old_in, _old_out, _old_err = sys.stdin, sys.stdout, sys.stderr
sys.stdin = io.StringIO(__exam_stdin)
_out = io.StringIO()
_err = io.StringIO()
sys.stdout = _out
sys.stderr = _err
_ok = True
try:
    exec(compile(__exam_code, "<solution.py>", "exec"), {"__name__": "__main__"})
except BaseException:
    _ok = False
    traceback.print_exc(file=_err)
finally:
    sys.stdin, sys.stdout, sys.stderr = _old_in, _old_out, _old_err
json.dumps({
    "ok": _ok,
    "stdout": _out.getvalue()[:65536],
    "stderr": _err.getvalue()[:16384]
})
`);
    const parsed = JSON.parse(resJson);
    self.postMessage({
      id,
      ok: Boolean(parsed.ok),
      stdout: parsed.stdout || "",
      stderr: parsed.stderr || "",
      runtimeMs: Math.max(1, Math.round(performance.now() - start)),
    });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      stdout: "",
      stderr: (err && err.message ? err.message : String(err)).slice(0, 16384),
      runtimeMs: Math.max(1, Math.round(performance.now() - start)),
    });
  }
};
