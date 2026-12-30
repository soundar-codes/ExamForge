# ExamForge 3.0 — AI-Powered Coding Assessment Platform Delivery Report

**Branch:** `feat/examforge-ai-post-exam-evaluation` (branched from `master` `291507f`)  
**Target Institution:** KIT – Kalaignar Karunanidhi Institute of Technology (Department of CSE)  
**Design Goal:** Support 60+ concurrent students during coding examinations with **$0 mandatory recurring infrastructure cost**.

---

## 1. Architecture Summary

ExamForge 3.0 eliminates live-exam dependency on external compilers, BullMQ/Redis workers, and paid AI APIs during student submissions:

1. **In-Browser Sample Execution (`apps/web/src/lib/browser-runner.ts`)**
   - Public sample test cases and custom inputs execute exclusively inside isolated Web Workers in the student's browser:
     - **JavaScript**: `apps/web/public/workers/js-runner.worker.js` (blocks `fetch`, `XMLHttpRequest`, `WebSocket`; captures stdout/stderr; enforces hard `worker.terminate()` timeout).
     - **Python 3**: `apps/web/public/workers/py-runner.worker.js` (Pyodide v0.27.4 WebAssembly; captures `sys.stdin`, `sys.stdout`, `sys.stderr`).
     - **C / C++ / Java**: Explicitly reported as unsupported for in-browser sample execution (no fabricated results); students still write code in Monaco and submit directly for post-exam evaluation.
   - Pre-exam readiness is surfaced on `/student/exam/[id]/precheck`.

2. **Durable PostgreSQL Submission (`apps/web/src/app/api/student/attempts/[attemptId]/submit-code/route.ts`)**
   - `Submit Code` validates the student's active attempt, exam deadline, and `idempotencyKey`.
   - Atomically persists `CodeSubmission` (`verdict: "PENDING_EVALUATION"`, `isFinal: true`) and `Answer` directly to Neon PostgreSQL.
   - Returns `"Code submitted successfully — evaluation pending."` with zero BullMQ, Redis, or AI calls on the hot path.

3. **Post-Exam Persistent AI Evaluation Queue (`apps/web/src/lib/ai-evaluator.ts`, `apps/web/src/app/api/teacher/exams/[id]/evaluate/route.ts`)**
   - Staff open `/teacher/exams/[id]/evaluate` (linked from `/teacher/exams` and `/teacher/exams/[id]/results`).
   - Supports `ENQUEUE`, `PROCESS_BATCH` (atomic 60s lease claiming), `PAUSE`, `RESUME`, `RETRY_FAILED`, `SAVE_RUBRIC`, and `APPROVE`.
   - Providers: `deterministic_rubric` (offline zero-quota fallback), `gemini_free`, `groq_free`, and `openai_compatible`.
   - Student PII is excluded from AI evaluation prompts; structured JSON totals are validated against rubric maximums.
   - Faculty review and `StaffGradeOverride` audit trail are required before publishing results (`/api/admin/exams/[id]/results`).

4. **Academic Class Marks Reports (`apps/web/src/lib/academic-report.ts`, `apps/web/src/app/api/admin/exams/[id]/reports/route.ts`)**
   - **PDF (`?format=pdf`)**: Pure-JS multi-page `%PDF-1.4` generator with KIT institution & CSE department headers, repeating table headers, `Page X of Y` footers, `DRAFT - UNPUBLISHED` watermark when unpublished, summary statistics, and faculty/HoD/Principal signature lines.
   - **Excel (`?format=xlsx`)**: Two-sheet workbook (`Class Marks` and `Summary`) via `xlsx`.
   - **CSV (`?format=csv`)**: Formula-injection-safe export (`=`, `+`, `-`, `@`, `\t`, `\r` prefixed with `'`).

---

## 2. Database Migration & Rollback

- **Additive SQL Migration:** `migrations/002_examforge3_evaluation.sql`
- **Prisma Schema:** `packages/db/prisma/schema.prisma`
  - Added `idempotency_key` (`@unique`) on `code_submissions`
  - Added `EvaluationJobStatus` enum
  - Added `grading_rubrics`, `evaluation_jobs`, `ai_evaluations`, and `staff_grade_overrides` tables
- **Rollback:** Drop the four new tables, drop `EvaluationJobStatus`, and drop `idempotency_key` from `code_submissions` (all existing user, exam, question, and submission data remains untouched).

---

## 3. Zero-Cost Hosting Feasibility

| Component | Hosting | Monthly Cost | Role in ExamForge 3.0 |
|---|---|---|---|
| Frontend & API | Vercel Hobby | \$0 | Next.js 15 App Router + API routes |
| Database | Neon PostgreSQL Free | \$0 | Primary durable store for exams, submissions, and evaluation queue |
| Sample Execution | Student Browser | \$0 | JS Web Worker + Pyodide WASM |
| Realtime (Optional) | Render Free / Polling | \$0 | Live monitoring; exam submission works without it |
| Post-Exam Grading | Staff-triggered Batch | \$0 | `deterministic_rubric` or free-tier Gemini/Groq API keys |

---

## 4. Security Verification

- **Hidden Test Isolation:** `POST /api/student/exams/[id]/start` filters `testCases: { where: { isHidden: false } }`; verified in `tests/examforge3_e2e.mjs` that hidden inputs/expected outputs never appear in student API responses.
- **Idempotency:** Duplicate `submit-code` requests with the same `idempotencyKey` return `duplicate: true` without creating duplicate `CodeSubmission` rows.
- **Result Privacy:** `/api/student/exams/[id]/result` blocks scores until `resultsPublished = true`.
- **Worker Isolation:** `js-runner.worker.js` shadows `fetch`, `XMLHttpRequest`, and `WebSocket` inside the Web Worker.
- **CSV Injection Guard:** `sanitizeCsvCell()` neutralizes spreadsheet formula prefixes.

---

## 5. Automated Verification & 60-Student Load Test Results

### 5.1 End-to-End Test (`node tests/examforge3_e2e.mjs`)
- **Result:** `PASS`
- Verified: teacher/student auth, hidden test case isolation, durable `PENDING_EVALUATION` submission, `idempotencyKey` deduplication, post-exam `ENQUEUE` → `PROCESS_BATCH` → `APPROVE` with `StaffGradeOverride` & attempt score recalculation, unpublished result privacy, and PDF/XLSX/CSV academic report generation.

### 5.2 Concurrent Load Test (`node tests/load_60_students.mjs` against local Next.js production server)
Each simulated student executed: Login → Precheck → Start → Autosave → Submit Code → Duplicate Idempotent Submit Code.

| Concurrency | Elapsed (s) | Total Reqs | Throughput (req/s) | Median (ms) | p95 (ms) | p99 (ms) | Error Rate | Lost Submissions |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 0.14 | 6 | 44.36 | 14.92 | 39.39 | 39.39 | 0% | 0 |
| 10 | 0.36 | 60 | 167.26 | 54.17 | 86.31 | 110.04 | 0% | 0 |
| 30 | 0.82 | 180 | 219.14 | 140.76 | 222.16 | 257.01 | 0% | 0 |
| **60** | **1.54** | **360** | **234.19** | **242.10** | **463.76** | **531.84** | **0%** | **0** |
| 75 | 1.48 | 450 | 304.38 | 205.85 | 423.93 | 483.82 | 0% | 0 |
