import { LocalBwrapDriver } from "./local-bwrap";
import { Judge0Driver } from "./judge0";
import type { ExecutionService } from "./types";

export function createExecutionService(): ExecutionService {
  const driver = (process.env.EXECUTION_DRIVER || "local").toLowerCase();
  if (driver === "judge0") {
    return new Judge0Driver(process.env.JUDGE0_URL);
  }
  return new LocalBwrapDriver();
}

export * from "./types";
