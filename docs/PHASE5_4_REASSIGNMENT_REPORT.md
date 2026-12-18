# Phase 5.4 — Exam Reassignment Report

## 1. Non-Destructive Architecture
- `Attempt` uniqueness changed from `(examId, studentId)` to `(examId, studentId, attemptNumber)` so previous attempts, scores, code submissions, and violation timelines are **never overwritten**.
- `ExamStudent` tracks `isReassigned`, `reassignedAt`, `availableFrom`, `availableUntil`, `maxAttempts`, and `reassignmentNote`.
- `ExamReassignment` (`exam_reassignments`) records every reassignment operation with `targetType`, `reason`, `studentCount`, and `reassignedById`.

## 2. Supported Targets & Permissions (`POST /api/teacher/exams/[id]/reassign`)
- Supports: `ALL`, `SELECTED`, `NOT_ATTEMPTED`, `ABSENT`, `FAILED`, `TERMINATED`, `SUBMITTED`.
- Enforces `assertExamAccess` (teachers can only reassign their own exams; admins can reassign platform-wide).
- Increments `maxAttempts` on targeted `ExamStudent` rows, creates a `Notification`, logs `EXAM_REASSIGNED` in `AuditLog`, and emits `exam:reassigned` over Socket.IO.

## 3. Verification (`tests/phase5_4.test.mjs`)
- Verified unauthorized teacher2 attempting to reassign teacher1's exam receives HTTP `403`.
- Verified student18 completes & locks `attemptNumber: 1`, teacher1 reassigns exam, student18 starts `attemptNumber: 2` (`a2.id !== a1.id`), and both attempts remain preserved in PostgreSQL.
