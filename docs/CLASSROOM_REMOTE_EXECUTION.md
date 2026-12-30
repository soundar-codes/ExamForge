# Classroom execution staging (60 students, zero paid services)

## Current production findings
The Render web service currently builds/starts only @exam/realtime, not @exam/worker.
The observed free service has one 0.15 CPU / 512 MiB instance in Oregon. Recent
idle samples showed roughly 128 MiB memory use and low CPU; no exam-period HTTP
latency measurements were available. These observations do not establish that
Render alone is the cause of all latency.

Keep the Next.js frontend on Vercel and Neon/Redis for durable state. Keep
Render as a lightweight WebSocket + queue broker, **not** a compiler. Free
Render services sleep after idle and have no production SLA, so this is a
staging experiment, not a guaranteed always-on exam platform.

## Remote execution
- Existing Judge0 driver remains available by setting EXECUTION_DRIVER=judge0,
  JUDGE0_URL and the provider's required authentication variables.
- New native OnlineCompiler driver selects real GCC/G++17, OpenJDK, Python,
  and Node from its documented compiler IDs. SQL remains the existing dedicated
  SQL runner. Configure EXECUTION_DRIVER=onlinecompiler and
  ONLINECOMPILER_API_KEY in the server's secret store, never in the frontend.
- The adapter requests the question's memory/time limits. Lower memory limits
  are checked against peak memory by the provider, not a strict allocation cap.
  Its time is wall time and certain runtimes receive startup allowances.
- Source and stdin are sent as-is, expected outputs stay in ExamForge. Visible
  output is compared with ExamForge's existing checker. Truncated results and
  infrastructure failures are not awarded or denied marks.
- The provider receives student code and test input, including hidden inputs
  only if ONLINECOMPILER_ALLOW_HIDDEN_TESTS=true. Keep that flag unset until
  the institution has approved data handling, retention, and exam use.
- No automatic switching to another vendor after an ambiguous request, or a
  browser interpreter for C/C++/Java. Judge0 is an administrator-selected
  alternative; a second provider needs approved credentials and quota.
- The adapter uses one run per test, paces requests at about 54/minute, and
  limits active worker jobs to four. This cap assumes one broker process per
  provider account; do not share the API key with additional brokers.

## Proposed Render service commands (do not deploy until tested)
Build:
```sh
pnpm install --frozen-lockfile && pnpm --filter @exam/shared build && pnpm --filter @exam/db generate && pnpm --filter @exam/db build && pnpm --filter @exam/realtime build && pnpm --filter @exam/worker build
```
Start:
```sh
node scripts/start-render-broker.mjs
```
Environment: NODE_ENV=production, EXECUTION_DRIVER, WORKER_CONCURRENCY=4,
REDIS_URL, DATABASE_URL, JWT_ACCESS_SECRET, existing CORS_ORIGINS (or existing
ALLOWED_ORIGINS), and the remote provider key. Configure privately using
the same Redis endpoint/logical DB as the Vercel web application and
the pooled Neon connection. Never change billing, rotate secrets or migrate
the database merely to try the broker.

## Capacity
Published free limits as checked 2026-12-29: 50,000 runs/month, 60 runs/minute,
4 concurrent runs. The driver leaves rate headroom (about 54/minute).
https://onlinecompiler.io/pricing
https://onlinecompiler.io/docs/run-code
https://onlinecompiler.io/docs/limits
https://onlinecompiler.io/privacy

For 60 students in a one-hour exam with 10 single-case Runs and 5
five-case Submits per student, budget 2,100 remote executions, or 35/minute
on average; more than a single test per Run increases this count. A burst
of 60 five-case Submits is 300 executions and will not finish instantly.
At about 54/minute it takes at least 5.5 minutes to admit all cases, and
compilation/resource latency can make it longer. Monitor quota and queue age.
No free API promises 60 simultaneous compilations or zero latency.

## Release and acceptance gates
- Run the isolated adapter tests with Node 22.13+ supporting stripTypeScriptTypes:
  node --test tests/remote-compiler.test.mjs
- Full workspace dependency install, typecheck/build, and existing tests.
- Confirm actual key and institution permission; test synthetic programs in
  C++17 (STL, long long, cin, multi-line), C, Python, Java, JS and SQL, plus
  compilation error, TLE, MLE, wrong answer, quota and reconnection.
- The existing worker rejects a grading result if the Attempt has become
  locked while it was queued. This is a release blocker for peak exam traffic.
  Add durable submitted-at records and finish grading legitimately accepted
  pre-deadline submissions after final submit/timeout, without admitting
  post-deadline code or reinstating terminated attempts. Test out-of-order
  results and exactly-once grading before exam deployment.
- Load test a disposable exam (not the live class): 60 authenticated students,
  repeated Run/Submit, autosave, timer midpoint, final-submit, exam start,
  extension preflight, multiline constraints, and disconnection. Track API
  p95, exam start, error rates, queue age, result delay, missed/duplicate grades,
  CPU/RAM, Redis and Postgres connections. Require zero lost answers/grades.
- If the free Render broker exhausts CPU/RAM during the test, consider moving
  the WebSocket layer to Cloudflare Durable Objects and a durable serverless
  queue after evaluating free-tier capacity. Netlify frontend hosting alone
  does not resolve the compiler or database bottleneck.
