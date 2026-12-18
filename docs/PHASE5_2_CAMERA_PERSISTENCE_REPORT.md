# Phase 5.2 — Camera Persistence Report

## 1. Problem Addressed
Previously, if a student's camera entered a black-screen or disconnected state during an active exam, refreshing the browser reset frontend React state and allowed the exam to render normally without restoring the locked camera-recovery state.

## 2. Server-Persisted State Machine
`Attempt` in `packages/db/prisma/schema.prisma` now stores:
- `cameraState`: `CAMERA_PENDING` | `CAMERA_ACTIVE` | `CAMERA_INVALID` | `CAMERA_RECOVERING` | `CAMERA_VALIDATED`
- `cameraInvalidAt`: `DateTime?`
- `cameraInvalidReason`: `String?`

## 3. Enforcement Points
1. **`POST /api/student/attempts/[attemptId]/camera-status`**: Transitions and persists `cameraState`, `cameraInvalidAt`, and `cameraInvalidReason` on the attempt record.
2. **`POST /api/student/exams/[id]/start`**: Returns persisted `cameraState` and `cameraInvalidReason` on initial load and after page refresh.
3. **Exam Take UI (`apps/web/src/app/student/exam/[id]/take/page.tsx`)**:
   - Initializes `cameraRecoveryRequired` from the server's `attempt.cameraState` (`CAMERA_INVALID` or `CAMERA_RECOVERING`) when `exam.requireCamera && !exam.isPractice`.
   - Keeps Monaco `readOnly: true`, disables Run/Submit/Final Submit, and renders the **Camera Validation Required** recovery overlay immediately on reload.
   - Requires real stream acquisition, valid video dimensions, active frames, non-black/non-frozen check, and face check before transitioning to `CAMERA_VALIDATED` and unlocking the editor.
4. **Server-Side Action Guards**:
   - `run/route.ts`, `submit-code/route.ts`, and manual `final-submit/route.ts` reject requests with HTTP `403` when `exam.requireCamera && !exam.isPractice` and `attempt.cameraState` is `CAMERA_INVALID` or `CAMERA_RECOVERING`.

## 4. Verification
- **Automated (`tests/phase5_2.test.mjs`)**: Verified `CAMERA_INVALID` persists across `/api/student/exams/[id]/start` reload and returns `403` on `/run`, `/submit-code`, and `/final-submit`.
- **Real Chrome (`tests/phase5_2_chrome.mjs`)**: Triggered `CAMERA_INVALID`, executed `Page.reload`, confirmed `Camera Validation Required` overlay remained visible and `window.monaco.editor.getEditors()[0].getRawOptions().readOnly === true`.
