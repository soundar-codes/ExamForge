/* Protocol is shared by the three classic workers. */
const LIMIT = 65536;
const send = (type, data = {}) => self.postMessage({type, ...data});
function capture() {
  let stdout = '', stderr = '', truncated = false;
  function append(key, chunk) {
    chunk = String(chunk);
    if (stdout.length + stderr.length + chunk.length > LIMIT) truncated = true;
    const part = chunk.slice(0, Math.max(0, LIMIT - stdout.length - stderr.length));
    if (key === 'stdout') stdout += part; else stderr += part;
  }
  return { out: s => append('stdout', s), err: s => append('stderr', s),
    result: () => ({stdout, stderr, truncated}) };
}
function errorText(e) { return e?.message || String(e); }
function setup(load, execute) {
  let ready = false, busy = false;
  self.onmessage = async ({data}) => {
    if (data.type === 'init' && !ready && !busy) {
      busy = true;
      try { await load(); ready = true; send('ready'); }
      catch (e) { send('initError', {error: errorText(e)}); }
      finally { busy = false; }
    } else if (data.type === 'run' && ready && !busy) {
      busy = true; const start = performance.now();
      const output = capture();
      try {
        const result = await execute(data, output);
        send('result', {...output.result(), duration: performance.now() - start, ...result});
      } catch (e) {
        send('result', {...output.result(), error: errorText(e), duration: performance.now() - start});
      } finally { busy = false; }
    }
  };
}
