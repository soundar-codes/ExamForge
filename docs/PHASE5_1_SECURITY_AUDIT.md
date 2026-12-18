# Phase 5.1 Security Audit

## Verified Controls
- **RBAC & Ownership**: Edge middleware ([middleware.ts](file:///home/soundar/Exam%20Platform/apps/web/src/middleware.ts)) + server-side `requireRole()` + `assertExamAccess()` enforce role and per-teacher exam ownership. Students receive `403` on admin/teacher endpoints and `403` on other students' BullMQ `jobId`s.
- **Hidden Test & Unpublished Result Isolation**: `start/route.ts` filters `isHidden: false` and strips `isCorrect`/`referenceSolution`. `GET /api/student/exams` masks `totalScore` when `resultsPublished === false`, and `GET /api/student/exams/[id]/result` returns `403` before publication and immediately after unpublishing.
- **Atomic Termination & Single Submit**: `proctor/route.ts` uses `SELECT ... FOR UPDATE` row-level locking; `final-submit/route.ts` uses atomic `updateMany` (`where: { isLocked: false }`). Terminated attempts (`TERMINATED_VIOLATION`) reject `autosave`, `run`, `submit-code`, and `/start` with `409`.
- **Last Active Admin Guard**: `PATCH /api/admin/users` blocks deactivating or demoting the last active `ADMIN` (`409`).
- **Execution Sandbox**: `LocalBwrapDriver` runs untrusted code in `bubblewrap` (`--unshare-net`, `--unshare-pid`, `--ro-bind / /`, `--tmpfs /tmp`) with `prlimit` CPU/file-size limits and 64KB output cap.
- **Distributed Rate Limiting**: Redis-backed `checkDistributedRateLimit` applied to `/api/auth/login` and `/api/auth/forgot-password`.

## Known Security & Browser Limitations
- Browser-level proctoring cannot detect second physical devices, off-camera phones, or separate OS applications.
- No supported browser API can identify specific extensions or tabs (such as Ask Gemini); focus-loss and `visibilitychange` are used as documented fallbacks.
- `LocalBwrapDriver` does not enforce cgroup v2 per-process memory hard-caps for JVM/Node; production multi-tenant deployments should use `EXECUTION_DRIVER=judge0` or isolated worker containers.
- HTTPS, production secrets, and automated PostgreSQL backups must be configured before public deployment.
