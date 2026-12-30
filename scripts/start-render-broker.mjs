import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL("../", import.meta.url)));

const hosted = process.env.EXECUTION_DRIVER === "onlinecompiler" || process.env.EXECUTION_DRIVER === "judge0";
if (process.argv.includes("--build")) {
  const commands = hosted ? [
    ["--filter", "@exam/shared", "build"],
    ["--filter", "@exam/db", "generate"],
    ["--filter", "@exam/db", "build"],
    ["--filter", "@exam/worker", "build"],
  ] : [];
  commands.push(["--filter", "@exam/realtime", "exec", "tsc"]);
  for (const args of commands) {
    const result = spawnSync("pnpm", args, { stdio: "inherit" });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
  process.exit(0);
}
if (!hosted && process.argv.includes("--realtime")) {
  const child = spawn(process.execPath, ["apps/realtime/dist/index.js"], { stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
  child.on("exit", code => { process.exitCode = code ?? 1; });
  child.on("error", () => { process.exitCode = 1; });
} else {


// Run only a remote execution broker on Render, never a native compiler/sandbox.
if (!["judge0", "onlinecompiler"].includes(process.env.EXECUTION_DRIVER || "")) {
  throw new Error("Set EXECUTION_DRIVER to a remote provider before starting the hosted broker.");
}
for (const key of ["REDIS_URL", "DATABASE_URL", "JWT_ACCESS_SECRET"]) {
  if (!process.env[key]) throw new Error(`Missing required server environment variable: ${key}`);
}

const children = [];
let stopping = false;
let timer;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  timer = setTimeout(() => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }, 25000);
  timer.unref();
}
function launch(path) {
  const child = spawn(process.execPath, [path], {
    stdio: "inherit",
    env: { ...process.env, WORKER_CONCURRENCY: process.env.WORKER_CONCURRENCY || "4" },
  });
  children.push(child);
  child.on("error", error => { console.error("Child startup failed:", error.message); shutdown(1); });
  child.on("exit", () => {
    if (!stopping) shutdown(1);
    if (children.every(c => c.exitCode !== null || c.signalCode !== null)) clearTimeout(timer);
  });
}
process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));
launch("apps/realtime/dist/index.js");
launch("apps/worker/dist/index.js");

}
