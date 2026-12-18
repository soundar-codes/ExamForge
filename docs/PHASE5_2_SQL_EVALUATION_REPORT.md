# Phase 5.2 — SQL Evaluation Report

## 1. SQL Question Support
- `QuestionType` includes `SQL`, with dedicated fields: `sqlDialect`, `sqlSchema`, `sqlSeedData`, `sqlOrderSensitive`.
- SQL questions require **at least 1 valid test case** (exempt from the 5-hidden-test-case rule for `CODING` questions).
- Teacher authoring UI (`apps/web/src/app/teacher/questions/page.tsx`) provides fields for Dialect, Schema SQL, Initial Data SQL, Order-Sensitive comparison toggle, Sample, and Hidden test cases.
- Student exam UI (`apps/web/src/app/student/exam/[id]/take/page.tsx`) displays the SQL Schema and Initial Data alongside the problem statement and configures Monaco with `sql` syntax highlighting.

## 2. Isolated Execution Engine (`apps/worker/src/execution/sql-runner.ts`)
- Uses in-memory `sql.js` (SQLite WASM) per test case execution — never touches the platform PostgreSQL database.
- Each test case creates a fresh isolated database instance, executes `sqlSchema` and `sqlSeedData`, then runs the student's query with a row cap and execution guard.
- **Dangerous SQL Blocking (`isDangerousStudentSql`)**: Rejects `DROP`, `DELETE`, `UPDATE`, `ALTER`, `TRUNCATE`, `INSERT`, `CREATE`, `ATTACH`, `DETACH`, `PRAGMA`, `REPLACE`, `VACUUM`, `REINDEX`, `GRANT`, `REVOKE`.
- **Comparison Modes**:
  - Order-insensitive (default): sorts normalized result rows before comparison.
  - Order-sensitive (`sqlOrderSensitive = true`): preserves exact row order.
  - Handles `NULL`, numeric, and string formatting consistently.

## 3. Verification
- **Automated (`tests/phase5_2.test.mjs`)**:
  - Verified SQL question creation with 1 test case returns `201`.
  - Verified `executeSqlCases` accepts valid `SELECT`, supports order-insensitive vs order-sensitive matching, and blocks `DROP TABLE students;`.
- **Real Chrome (`tests/phase5_2_chrome.mjs`)**:
  - Verified student switches to an imported SQL question, sees `SCHEMA (POSTGRESQL)` and `Initial Data`, submits `SELECT name FROM students WHERE marks > 75;`, and receives `Passed: 1/1` (`Accepted`).
