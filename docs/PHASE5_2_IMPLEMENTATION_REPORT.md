# Phase 5.2 — Implementation Report

## 1. Summary
Phase 5.2 implemented and verified four major capabilities on top of the existing Phase 5.1 Exam Platform without breaking existing workflows:
1. **Server-Persisted Camera Validation & Black-Screen Refresh Persistence**
2. **Minimum 5 Hidden Test Cases Enforcement for `CODING` Questions**
3. **Isolated SQL Question Authoring & Evaluation Engine (`sql.js`)**
4. **Multi-Format Question File Import, Downloadable Templates & Staged Review Screen**

## 2. Database Schema & Shared Package Changes
- **`packages/db/prisma/schema.prisma`**:
  - Added `SQL` to `QuestionType` enum.
  - Added `CameraState` enum: `CAMERA_PENDING`, `CAMERA_ACTIVE`, `CAMERA_INVALID`, `CAMERA_RECOVERING`, `CAMERA_VALIDATED`.
  - Added SQL fields to `Question`: `sqlDialect`, `sqlSchema`, `sqlSeedData`, `sqlOrderSensitive`.
  - Added server-persisted camera fields to `Attempt`: `cameraState`, `cameraInvalidAt`, `cameraInvalidReason`.
  - Added `ImportBatch` model for idempotent staged file imports (`PENDING`, `COMMITTED`, `FAILED`).
- **`packages/shared/src/index.ts`**:
  - Added `"sql"` to `LANGUAGES` and `"SQL"` to `QUESTION_TYPES`.
  - Extended `createQuestionSchema` with `sqlDialect`, `sqlSchema`, `sqlSeedData`, `sqlOrderSensitive`.

## 3. Files Added / Modified
- **Camera Persistence**:
  - `apps/web/src/app/api/student/attempts/[attemptId]/camera-status/route.ts`
  - `apps/web/src/app/api/student/exams/[id]/start/route.ts`
  - `apps/web/src/app/api/student/attempts/[attemptId]/run/route.ts`
  - `apps/web/src/app/api/student/attempts/[attemptId]/submit-code/route.ts`
  - `apps/web/src/app/api/student/attempts/[attemptId]/final-submit/route.ts`
  - `apps/web/src/app/student/exam/[id]/take/page.tsx`
- **SQL Evaluation**:
  - `apps/worker/src/execution/sql-runner.ts` (`executeSqlCases`, `isDangerousStudentSql`)
  - `apps/worker/src/index.ts`, `apps/worker/src/execution/local-bwrap.ts`, `apps/worker/src/execution/judge0.ts`, `apps/worker/src/types.d.ts`
- **5+ Hidden Test Cases & Question Import**:
  - `apps/web/src/app/api/teacher/questions/route.ts`
  - `apps/web/src/app/api/teacher/questions/[id]/route.ts`
  - `apps/web/src/lib/question-parser.ts`
  - `apps/web/src/app/api/teacher/questions/template/route.ts`
  - `apps/web/src/app/api/teacher/questions/import/parse/route.ts`
  - `apps/web/src/app/api/teacher/questions/import/commit/route.ts`
  - `apps/web/src/app/teacher/questions/page.tsx`

## 4. Automated & Real-Chrome Test Results
| Suite | Passed | Failed | Skipped | Total |
|---|---:|---:|---:|---:|
| `tests/phase5_2.test.mjs` | 1 | 0 | 0 | 1 |
| `tests/phase5_2_chrome.mjs` (Real Chrome CDP) | 1 | 0 | 0 | 1 |
| `tests/phase5_1.test.mjs` | 1 | 0 | 0 | 1 |
| `tests/strict-proctoring.test.mjs` | 1 | 0 | 0 | 1 |
| `tests/proctoring-camera.test.mjs` | 2 | 0 | 0 | 2 |
| `tests/phase4.test.mjs` | 2 | 0 | 0 | 2 |
| `tests/phase3.test.mjs` | 1 | 0 | 0 | 1 |
| `tests/java-sandbox.test.mjs` | 2 | 0 | 0 | 2 |
| `tests/phase2.test.mjs` | 5 | 0 | 0 | 5 |
| `tests/audit-e2e.test.mjs` | 1 | 0 | 0 | 1 |
| `tests/acceptance-browser.mjs` (Real Chrome CDP, 6 stages) | 1 | 0 | 0 | 1 |
| **Total** | **18** | **0** | **0** | **18** |

Note: Because suites share seeded demo accounts with single-session token rotation and a 20 req/min Redis login rate limit (`rl:login:local`), suites are executed sequentially.
