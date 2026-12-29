importScripts('./workerCommon.js');
const BASE = 'https://cdn.jsdelivr.net/npm/pyodide@0.27.7/';
let py;
setup(async () => {
  send('progress', {detail: 'Downloading Python runtime and standard library…'});
  importScripts(BASE + 'pyodide.js');
  py = await loadPyodide({indexURL: BASE});
}, async ({code, input}, output) => {
  py.globals.set('_lab_input', input);
  // Capture exact stdout, including print(..., end=""), without unlimited output allocation.
  py.runPython(`import sys, io
class _LabStream(io.StringIO):
    def write(self, value):
        if self.tell() + len(value) > 65536:
            super().write(value[:max(0, 65536 - self.tell())])
            raise RuntimeError("Output limit exceeded (64 KiB)")
        return super().write(value)
sys.stdin = io.StringIO(_lab_input)
sys.stdout = _LabStream()
sys.stderr = _LabStream()`);
  const namespace = py.toPy({__name__: "__main__"});
  let error;
  send('executing');
  const start = performance.now();
  try { await py.runPythonAsync(code, {globals: namespace}); }
  catch (e) { error = errorText(e); }
  finally {
    try { output.out(py.runPython('sys.stdout.getvalue()')); output.err(py.runPython('sys.stderr.getvalue()')); } catch {}
    namespace.destroy();
  }
  return {error, duration: performance.now()-start};
});
