# Phase 5.2 — Question Import & 5-Hidden-Test Report

## 1. Minimum 5 Hidden Test Cases (`CODING`)
- `POST /api/teacher/questions`, `PATCH /api/teacher/questions/[id]`, and `POST /api/teacher/questions/import/commit` enforce `>= 1` sample test case and `>= 5` hidden test cases for `CODING` questions.
- Existing `CODING` questions in the Question Bank with `< 5` hidden cases are flagged with `needsMoreHiddenTests: true` and a warning badge in `/teacher/questions` without deleting or fabricating test cases.
- `SQL` questions require `>= 1` valid test case.
- Hidden test cases are never returned in student-facing APIs.

## 2. Multi-Format Question File Import
- **Supported formats**: `.docx`, `.pdf` (text-based), `.txt`, `.md`, `.csv`, `.json`, `.xlsx`.
- **Upload security**: Extension + MIME validation, 5 MB file size cap, text sanitization, and explicit OCR-required error for scanned/image-only PDFs with insufficient selectable text. Unsafe files (e.g., `.sh`) are rejected with HTTP `400`.
- **Downloadable Templates (`GET /api/teacher/questions/template`)**:
  - `format=docx` (`question-import-template.docx`)
  - `format=csv` (`question-import-template.csv`)
  - `format=json` (`question-import-template.json`)
  - `format=example12` (`question-import-example-12.docx` with 4 Coding, 4 SQL, and 4 MCQ questions)
- **Review Screen & Idempotent Commit**:
  - `POST /api/teacher/questions/import/parse` creates a `PENDING` `ImportBatch` and returns extracted questions with per-question validation warnings.
  - Teachers can edit any extracted question, toggle approval, remove items, approve all valid, and commit via `POST /api/teacher/questions/import/commit`.
  - Duplicate commits on the same `batchId` are rejected with HTTP `409`.

## 3. Verification
- **Automated (`tests/phase5_2.test.mjs`)**:
  - Verified `< 5` hidden cases rejected (`400`), `5` hidden cases accepted (`201`), `SQL` with 1 test accepted (`201`).
  - Verified `.sh` rejected (`400`), 12-question `.docx` extracted `12/12` and committed `created: 12, failed: 0`, duplicate commit returned `409`, and `.xlsx` import succeeded.
- **Real Chrome (`tests/phase5_2_chrome.mjs`)**:
  - Uploaded 12-question `.docx` via **Import Questions from File** in `/teacher/questions`, edited Q1, approved all valid, committed 12/12, and verified persistence after `Page.reload`.
