# Phase 5.4 — Coding Platform Import Report

## 1. Supported Adapters (`apps/web/src/lib/platform-importers.ts`)
- Independent source adapters for **LeetCode**, **CodeChef**, and **HackerRank**:
  - **LeetCode**: Validates `/problems/<slug>/`, queries public GraphQL metadata (`title`, `difficulty`, `topicTags`, `content`, `isPaidOnly`). Paid-only problems respect paywalls (`Requires Teacher Content`).
  - **CodeChef**: Validates `/problems/<CODE>`, queries public practice problem API (`problem_name`, `body`, `tags`).
  - **HackerRank**: Validates `/challenges/<slug>`, queries public REST challenge metadata (`name`, `body_html`, `difficulty_name`).
- Respects platform restrictions: never bypasses logins, CAPTCHAs, paywalls, or anti-bot protections, and never invents hidden test cases.
- When external platforms restrict full statements or test cases, returns `Partial Import` or `Requires Teacher Content` with attribution URL so teachers can supply authorized content and 5+ hidden test cases before committing to **ONE Exam** via `POST /api/teacher/exams/import-platform/commit`.

## 2. Verification
- Verified in `tests/phase5_4.test.mjs`: invalid URL returns `Invalid URL`; valid LeetCode URL returns structured `Partial Import` / `Requires Teacher Content` metadata with attribution.
