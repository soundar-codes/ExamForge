# Phase 5.4 — Security Audit

## 1. Controls Verified
- **ZIP Upload Security (`apps/web/src/lib/zip-exam-parser.ts`)**:
  - Rejects zip-slip traversal (`..`, leading `/`/`\`), blocked executable extensions (`.sh`, `.exe`, `.bat`, `.cmd`, `.ps1`, `.jar`, `.bin`), files >15 MB, >500 entries, and >40 MB uncompressed payload (zip-bomb mitigation).
  - Never executes uploaded files.
- **Coding Platform Import (`apps/web/src/lib/platform-importers.ts`)**:
  - Respects paywalls (`isPaidOnly` on LeetCode), rate limits, and missing public APIs (`Requires Teacher Content`). Never bypasses login/CAPTCHA/anti-bot controls and never fabricates hidden test cases.
- **AI Assistant (`POST /api/assistant/chat`)**:
  - Strictly enforces `Role.TEACHER` / `Role.ADMIN` (`403` for `STUDENT`).
  - API keys (`OPENAI_API_KEY` / `GEMINI_API_KEY`) stay server-side; never sends student passwords or hidden tests; never executes mutations from chat.
- **Reassignment & Scheduling RBAC**:
  - Enforces `assertExamAccess` (cross-teacher reassignment returns `403`).
  - Preserves historical attempts (`Attempt` `attemptNumber` sequence) and records `EXAM_REASSIGNED` / `EXAM_SCHEDULE_UPDATED` in `AuditLog`.
- **Preserved Existing Controls**:
  - Hidden test cases never returned to student APIs; unpublished results return `403`; `CAMERA_INVALID` blocks `run`/`submit-code`/`final-submit`; single-session & Redis-backed login rate limiting active.
