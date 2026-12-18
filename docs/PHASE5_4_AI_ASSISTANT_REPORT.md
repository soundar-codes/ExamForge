# Phase 5.4 — Exam Platform Assistant Report

## 1. Role Restrictions & Visibility
- **Exclusive to Teachers & Admins**:
  - Floating `Exam Platform Assistant` widget (`apps/web/src/components/portal-assistant-widget.tsx`) is rendered inside `AppShell` only when `role === "TEACHER" || role === "ADMIN"`.
  - Dedicated pages: `/teacher/assistant` and `/admin/assistant`.
  - Backend API (`POST /api/assistant/chat`) enforces `requireRole([Role.TEACHER, Role.ADMIN])` — student requests receive HTTP `403 Forbidden`.

## 2. Grounding & AI Configuration Behavior
- Retrieval-grounded against `HELP_KB` covering Question Bank, 5+ hidden test cases, SQL questions, ZIP upload, Coding Platform import, scheduling, reassignment, live monitoring, results/reports, user management, and worker/platform health.
- Supports `OPENAI_API_KEY` or `GEMINI_API_KEY` server-side when configured.
- When no AI provider key is configured in the environment, returns `configRequired: true` with an explicit configuration notice alongside grounded platform documentation links — never fakes LLM responses.

## 3. Verification
- Automated (`tests/phase5_4.test.mjs`): Student -> `403`, Teacher -> `200` (ZIP help), Admin -> `200` (User management help).
- Real Chrome (`tests/phase5_4_chrome.mjs`): Confirmed `[data-testid="assistant-fab"]` is absent for Student and interactive for Teacher.
