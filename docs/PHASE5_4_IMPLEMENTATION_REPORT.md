# Phase 5.4 — Implementation Report

## 1. Overview
Phase 5.4 upgraded the Exam Platform across theme persistence, portal navigation/UX, safe demo-data cleanup, animated code execution/submission, single-exam 20-question ZIP import, external coding-platform link import, role-restricted AI Assistant, easy scheduling (`Asia/Kolkata`), realtime exam auto-activation without refresh, and non-destructive exam reassignment.

## 2. Database Schema Changes (`packages/db/prisma/schema.prisma`)
- `User.preferredTheme` (`String @default("system")`)
- `ExamStudent`: `isReassigned`, `reassignedAt`, `availableFrom`, `availableUntil`, `maxAttempts`, `reassignmentNote`
- `ExamReassignment` model (`exam_reassignments` table)
- `Attempt`: `attemptNumber`, `isLatest`, updated unique constraint to `@@unique([examId, studentId, attemptNumber])`

## 3. APIs Added / Updated
- `GET/PATCH /api/auth/preferences` — DB-backed user theme preference
- `GET /api/student/exams` — Bucketed `LIVE` / `UPCOMING` / `PAST` exams, `summary`, `profile`, `notifications`, unpublished score protection
- `POST /api/student/exams/[id]/start` — Reassignment window support, auto-transition `SCHEDULED -> LIVE`, multi-attempt creation when `maxAttempts > 1`, returns `attemptNumber`
- `GET /api/teacher/exams/zip-template` — Downloadable `exam-package-template.zip`
- `POST /api/teacher/exams/import-zip/parse` & `POST /api/teacher/exams/import-zip/commit` — Staged, idempotent 20-question ZIP -> 1 Exam import
- `POST /api/teacher/exams/import-platform` & `POST /api/teacher/exams/import-platform/commit` — LeetCode / CodeChef / HackerRank adapters & 1-Exam commit
- `POST /api/assistant/chat` — Role-restricted (`TEACHER`/`ADMIN`, `403` for `STUDENT`) retrieval-grounded assistant
- `PATCH /api/teacher/exams/[id]/schedule` — Schedule validation, audit log, notification, and `exam:schedule_updated` realtime emit
- `POST /api/teacher/exams/[id]/reassign` — Non-destructive exam reassignment, audit log, notification, and `exam:reassigned` realtime emit
