# Phase 5.4 — ZIP Test Import Report

## 1. Workflow & Architecture
- **Parser (`apps/web/src/lib/zip-exam-parser.ts`)**:
  - Supports `manifest.json`, `questions/Q001.json...`, and optional `testcases/<id>/sample|hidden/*.in|*.out` (with fallback discovery of `questions/*.json`).
  - Security: 15 MB ZIP cap, 40 MB uncompressed cap (zip-bomb guard), max 500 entries, zip-slip (`..` / leading `/`) rejection, and blocked executable extensions (`.sh`, `.exe`, `.bat`, `.cmd`, `.ps1`, `.jar`, `.bin`).
- **Single-Exam Atomic Commit (`POST /api/teacher/exams/import-zip/commit`)**:
  - Enforces `>= 1` sample & `>= 5` hidden test cases for `CODING`, `>= 1` test case for `SQL`, and `>= 2` options for MCQs.
  - Creates all approved questions and **ONE `Exam`** record linking them in manifest order inside a single `prisma.$transaction`.
  - Uses `ImportBatch` to prevent duplicate exam creation on retry (`409 Conflict`).

## 2. Verification
- **Automated (`tests/phase5_4.test.mjs`)**: Verified zip-slip (`400`), `.sh` inside ZIP (`400`), 20-question ZIP (`15` Coding + `3` SQL + `2` MCQ) -> `questionsFound: 20, questionsAdded: 20, examsCreated: 1`, and duplicate commit -> `409`.
- **Real Chrome (`tests/phase5_4_chrome.mjs`)**: Uploaded a 20-question `.zip` via **Upload Test ZIP** on `/teacher/exams`, verified `Detected 20 questions`, clicked **Create Test**, confirmed `Exams created: 1`, and verified persistence (`P54 Chrome 20-Q ZIP Exam` with `20 Qs`) after `Page.reload()`.
