# Phase 5.2 — Real Chrome Acceptance Report

## 1. Environment
- Web Server: Next.js 15.5.31 (`http://localhost:3000`)
- Realtime Server: Socket.IO (`http://localhost:3001`)
- Worker: BullMQ (`code-execution`, concurrency=4; `sql`, `python`, `javascript`, `c`, `cpp`, `java` all verified at startup)
- Browser: Google Chrome (`/usr/bin/google-chrome`, headless CDP with fake media stream flags for automated camera tests)

## 2. Phase 5.2 Chrome Acceptance (`tests/phase5_2_chrome.mjs`)
1. **Teacher 12-Question DOCX Import**:
   - Logged in as `teacher1@exam.local`, navigated to `/teacher/questions`.
   - Clicked **Import Questions from File**, uploaded 12-question `.docx`.
   - Confirmed all 12 extracted questions appeared in the review screen.
   - Edited Question 1 title, clicked **Approve All Valid**, clicked **Create Questions**.
   - Confirmed `Created: 12` summary, executed `Page.reload`, and verified all 12 questions persisted in the Question Bank.
2. **Student Coding + SQL Exam & Black-Screen Refresh Persistence**:
   - Created an exam containing an imported Coding question (variant with 1 sample + 5 hidden cases) and an imported SQL question.
   - Logged in as `student20@exam.local`, opened `/student/exam/[id]/take`.
   - Submitted Python solution for Q1 -> verified `Accepted`.
   - Switched to Q2 (SQL), verified `SCHEMA (POSTGRESQL)` rendered, submitted `SELECT name FROM students WHERE marks > 75;` -> verified `Passed: 1/1`.
   - Set attempt `cameraState` to `CAMERA_INVALID`, executed `Page.reload`, and verified **Camera Validation Required** overlay persisted and Monaco `readOnly === true`.

## 3. Full Regression Chrome Acceptance (`tests/acceptance-browser.mjs`)
All 6 stages passed after Phase 5.2 changes:
1. Admin login & all admin pages
2. Teacher question authoring (with 5+ hidden tests), exam creation & student enrollment
3. Student precheck (network + fake camera) & exam start
4. Resizable splitters, expand/reset layout, focus-loss lock, phone fixture & all 5 languages (`python`, `javascript`, `c`, `cpp`, `java`)
5. Timer, autosave, refresh/resume, proctoring, result privacy & single final submit
6. Live monitor, publish/unpublish privacy & CSV report
