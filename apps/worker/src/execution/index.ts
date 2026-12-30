import { LocalBwrapDriver } from "./local-bwrap";
import { Judge0Driver } from "./judge0";
import { OnlineCompilerDriver } from "./onlinecompiler";
import type { ExecutionService } from "./types";

export function createExecutionService(): ExecutionService {
  const driver = (process.env.EXECUTION_DRIVER || "local").toLowerCase().trim();
  if (driver === "onlinecompiler") return new OnlineCompilerDriver();
  if (driver === "judge0") {
    const url = process.env.JUDGE0_URL?.trim();
    if (!url) {
      throw new Error("EXECUTION_DRIVER=judge0 requires JUDGE0_URL to be configured.");
    }
    return new Judge0Driver(url);
  }
  if (driver === "local") return new LocalBwrapDriver();
  throw new Error("Unsupported EXECUTION_DRIVER; choose local, judge0 or onlinecompiler.");
}

export * from "./types";

