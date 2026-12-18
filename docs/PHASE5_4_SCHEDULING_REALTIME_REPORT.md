# Phase 5.4 — Scheduling & Realtime Auto-Activation Report

## 1. Easy Teacher Scheduling (`apps/web/src/app/teacher/exams/page.tsx` + `PATCH /api/teacher/exams/[id]/schedule`)
- Displays `Asia/Kolkata (IST)` default timezone while persisting UTC ISO timestamps.
- Provides date/time pickers and quick duration presets (`30m`, `60m`, `90m`, `120m`).
- Rejects `endTime <= startTime` with HTTP `400`, logs `EXAM_SCHEDULE_UPDATED` to `AuditLog`, creates a `Notification`, and emits `exam:schedule_updated` over Socket.IO.

## 2. Automatic Exam Activation Without Page Refresh
- **Server-Side Scheduler (`apps/worker/src/index.ts`)**: Runs a 3-second check transitioning `SCHEDULED` exams with `startTime <= now < endTime` to `LIVE`, recording a `Notification`, and publishing `exam:available` to `realtime:emit` (`exam:${exam.id}`).
- **Student Portal (`apps/web/src/app/student/page.tsx`)**:
  - Syncs `serverOffsetMs` from `/api/student/exams`, ticks countdowns every second, subscribes to Socket.IO `exam:available` and `exam:schedule_updated`, and re-verifies with `/api/student/exams` when the scheduled boundary arrives.
  - Displays `"Your scheduled exam ... is now available."` banner (`data-testid="exam-available-banner"`), moves the exam from `Upcoming` to `Live Exams`, and enables `Start Exam` without requiring a browser refresh.
- **Real Chrome Verification (`tests/phase5_4_chrome.mjs`, Test G)**: Scheduled an exam 7 seconds in the future, kept Chrome open on `/student?tab=upcoming`, observed automatic activation banner and `Start Exam` enablement without `Page.reload()`.
