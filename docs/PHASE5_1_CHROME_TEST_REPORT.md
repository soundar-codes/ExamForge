# Phase 5.1 Real Chrome Browser Test Report

- **Browser**: Headless Google Chrome (`google-chrome --headless=new --remote-debugging-port=9222 --use-fake-ui-for-media-stream --use-fake-device-for-media-stream`, viewport `1280x800`).
- **Test Script**: [tests/acceptance-browser.mjs](file:///home/soundar/Exam%20Platform/tests/acceptance-browser.mjs).

## Verified Real-Chrome Flows
1. **Admin**: Logged in via `/login`, verified `/admin`, `/admin/users`, `/admin/templates`, `/admin/analytics` render cleanly.
2. **Teacher**: Logged in, verified `/teacher/questions`, created a coding question, created an exam, and enrolled `student15@exam.local`.
3. **Student Precheck**: Verified network check, rejected `black`, `frozen`, `disconnected`, `no_face`, and `multiple_faces` camera fixtures, and passed with fake camera stream.
4. **Monaco & False-Violation Fix**: Clicked inside `.monaco-editor`, focused editor, moved mouse, typed code, selected text, and dragged horizontal/vertical splitters + Expand/Reset layout — `Violations: 0/20` confirmed.
5. **All 5 Languages & Formatted Output**: Submitted Python, JavaScript, C, C++, and Java through the UI; verified `Sample Test #1` (Run) and `Passed: 2/2` + `Accepted` badge (Submit) without raw JSON.
6. **Focus-Loss Lock, Phone Fixture, Autosave & Final Submit**: Verified `window.blur` locked Monaco (`readOnly: true`) and `window.focus` unlocked it; verified phone fixture warning; verified autosave across `Page.reload`; verified `Submitted (Results Pending Publication)` and `403` on `/api/student/exams/[id]/result` before publication.
7. **Live Monitor & Publish/Unpublish Privacy**: Verified `/teacher/exams/[id]/monitor` showed `student15@exam.local`; verified `Publish Results` enabled student result (`200`), `Unpublish Results` revoked it (`403`), and CSV export included `student15@exam.local`.
