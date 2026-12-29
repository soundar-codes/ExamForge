# Hosted coding worker

Keep the current Vercel frontend/API, Render Socket.IO service, Neon database and production Redis. The grading worker connects outbound to Redis and Neon, and does not need a public HTTP endpoint. A worker using local Redis cannot consume production jobs.

## Connect the existing Ubuntu worker

From the repository root on the dedicated worker machine, update to the latest master only if your working tree is clean. Keep the existing environment file private.

```bash
git pull --ff-only origin master
pnpm install --frozen-lockfile
pnpm --filter @exam/db generate
pnpm --filter @exam/db build
pnpm --filter @exam/shared build
pnpm --filter @exam/worker build
node --env-file=.env scripts/check-production-worker.mjs
```

If the endpoint comparison fails, open the Vercel project Settings → Environment Variables → Production. Set the worker's local REDIS_URL to the same TLS Redis TCP URL and DATABASE_URL to the same production Neon DB. Do not paste secret values into chat or commit them. Use the connection test again. A match identifies the endpoint and logical Redis DB, not proof of database credentials; the worker separately checks DB connectivity before registering.

```bash
NODE_ENV=production WORKER_CONCURRENCY=2 node --env-file=.env apps/worker/dist/index.js
```

Confirm all six startup language flags and then visit https://exam-forge-alpha.vercel.app/api/health. Check the heartbeat age and language flags. This is a readiness check, not proof of a successful student submission.

## Free cloud option

Use a dedicated Oracle Cloud Always Free Ubuntu VM (Ampere A1 only if the tenancy console explicitly marks it Always Free, within current CPU/RAM/storage quota and capacity). Do not upgrade the account or provision a paid shape; stop if capacity is unavailable. Oracle may reclaim underutilized instances. Free Render web services can sleep and share monthly hours, while continuous background workers are billed.

Use a dedicated unprivileged account, install Node 22+ and pnpm, bubblewrap, util-linux, gcc, g++, python3, openjdk-21-jdk and git. Keep secrets in a private file outside the student writable sandbox. Allow only administrator SSH inbound; no public Redis or code-execution port. Configure a private systemd service under the dedicated account with Restart=on-failure, bounded TasksMax and MemoryMax suitable for the VM, and the production startup command above. Keep the existing worker stopped before switching instances. Verify namespace permissions and all languages before users connect. Never fall back to unsandboxed execution. Bubblewrap alone is not a hardened multi-tenant platform; use additional cgroup/per-job isolation and a dedicated VM or professionally maintained isolated runner before high-stakes untrusted exams.

## Test before a 60-student exam

Run a practice question for each language (C, C++, Python, Java, JavaScript: input two integers on different lines and output their sum; SQL: SELECT 42). Check visible sample, custom multiline stdin, correct and incorrect submissions, timeouts, and that hidden cases are never displayed. Check that a malicious program cannot read worker env/secrets or access the network. SQL uses an isolated worker thread with a deadline and capped returned results, but its WASM allocations are not fully constrained by V8 heap limits.

Ramp 10, 30 and 60 distinct test accounts on a staging database and practice exam. Record p95 queue wait, time to result, errors, dropped jobs, CPU/RAM, Redis command limits and DB latency. At two execution slots, a burst of 60 single-second jobs needs at least 30 seconds of processing; at three seconds per job, ~90 seconds. Compilation and multiple test cases can increase duration. Free cloud capacity cannot guarantee immediate results for 60 concurrent coding submissions.
