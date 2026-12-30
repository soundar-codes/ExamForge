// Isolated C / C++17 WebAssembly Compiler & Runner (Clang-WASM via jsDelivr)
let clangCompilerPromise = null;

async function getCompiler(lang) {
  if (!clangCompilerPromise) {
    clangCompilerPromise = import("https://cdn.jsdelivr.net/npm/@live-codes/clang-wasm/+esm");
  }
  const mod = await clangCompilerPromise;
  const createCompiler = mod.createCompiler || mod.default?.createCompiler || mod.default;
  if (typeof createCompiler !== "function") {
    throw new Error("Clang-WASM createCompiler export unavailable");
  }
  return await createCompiler(lang === "c" ? "c" : "cpp", {
    baseUrl: "https://cdn.jsdelivr.net/npm/@live-codes/clang-wasm@0.3.0/assets/",
  });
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
    const stderr = String(result?.stderr ?? "");
    self.postMessage({
      id,
      ok: exitCode === 0,
      stdout,
      stderr: exitCode !== 0 && !stderr ? `Process exited with code ${exitCode}` : stderr,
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
