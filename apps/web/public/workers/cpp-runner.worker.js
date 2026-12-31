// Isolated C / C++17 WebAssembly Compiler & Runner (Clang-WASM via jsDelivr)
let clangModulePromise = null;
const compilerByLang = new Map();

async function getCompiler(lang) {
  const key = lang === "c" ? "c" : "cpp";
  if (compilerByLang.has(key)) {
    return compilerByLang.get(key);
  }
  const initP = (async () => {
    if (!clangModulePromise) {
      clangModulePromise = import("https://cdn.jsdelivr.net/npm/@live-codes/clang-wasm/+esm");
    }
    const mod = await clangModulePromise;
    const createCompiler = mod.createCompiler || mod.default?.createCompiler || mod.default;
    if (typeof createCompiler !== "function") {
      throw new Error("Clang-WASM createCompiler export unavailable");
    }
    return await createCompiler(key, {
      baseUrl: "https://cdn.jsdelivr.net/npm/@live-codes/clang-wasm@0.3.0/assets/",
    });
  })();
  compilerByLang.set(key, initP);
  try {
    return await initP;
  } catch (err) {
    compilerByLang.delete(key);
    throw err;
  }
}

self.onmessage = async (event) => {
  const { id, language, code, stdin } = event.data || {};
  const t0 = performance.now();
  try {
    const compiler = await getCompiler(language);
    const result = await compiler.run(code, stdin || "", {
      std: language === "c" ? "gnu11" : "gnu++17",
    });
    const runtimeMs = Math.round(performance.now() - t0);
    const exitCode = typeof result?.exitCode === "number" ? result.exitCode : 0;
    const stdout = String(result?.stdout ?? result?.output ?? "");
    const rawStderr = String(
      result?.stderr ||
        result?.error ||
        result?.diagnostics ||
        result?.compileOutput ||
        ""
    );
    const compileFailed = Boolean(
      result?.compileError ||
        result?.diagnostics ||
        (exitCode !== 0 && !stdout && !rawStderr)
    );
    const stderr =
      rawStderr ||
      (compileFailed
        ? "Compilation Error: clang compilation failed (no stderr output)"
        : exitCode !== 0
        ? `Process exited with code ${exitCode}`
        : "");
    self.postMessage({
      id,
      ok: exitCode === 0 && !compileFailed,
      stdout,
      stderr,
      runtimeMs,
    });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      stdout: "",
      stderr: `C/C++ WASM runtime error: ${err instanceof Error ? err.message : String(err)}`,
      runtimeMs: Math.round(performance.now() - t0),
    });
  }
};
