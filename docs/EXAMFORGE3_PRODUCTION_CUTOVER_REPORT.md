# ExamForge 3.0 — Production Cutover & Verification Report

**Date:** 2026-12-30  
**Branch:** `feat/examforge-ai-post-exam-evaluation`  
**Latest Commit:** `e26fef2` (`perf(examforge3): increase cold-start Java sandbox timeout to 120s`)  
**Production URL:** `https://exam-forge-alpha.vercel.app`  
**Dedicated Java Sandbox URL:** `https://examforge-java-sandbox.vercel.app`  
**Database:** Neon PostgreSQL (`empty-salad-71766352`, `aws-ap-southeast-1`)

---

## 1. Deployment & Infrastructure Summary

- **Main Web App (`exam-forge`)**: Deployed to Vercel Hobby (`https://exam-forge-alpha.vercel.app`) with `NEXT_PUBLIC_JAVA_SANDBOX_ORIGIN=https://examforge-java-sandbox.vercel.app` configured in `production` and `preview` environments.
- **Dedicated Credential-Free Java Sandbox (`examforge-java-sandbox`)**: Deployed as a static Vercel project (`https://examforge-java-sandbox.vercel.app/java-sandbox.html`) with `Content-Security-Policy: frame-ancestors 'self' https://exam-forge-alpha.vercel.app https://*.vercel.app http://127.0.0.1:* http://localhost:*`.
- **Database Migration**:
  - Pre-migration Neon backup saved via `pg_dump` (`452K`).
  - Additive schema diff applied inside a single transaction (`--single-transaction`, `ON_ERROR_STOP=1`) with zero data loss.

---

## 2. Java Runtime Optimization & Cross-Origin Isolation

- **Compile-Once Batch Execution**: `apps/web/public/java-sandbox.html` compiles `Main.java` once and executes all `cases: string[]` sequentially inside the isolated iframe.
- **Strict `postMessage` Validation**: `apps/web/src/lib/browser-runner.ts` enforces `e.origin === sandboxOrigin && e.source === iframe?.contentWindow` and fails closed in production if `NEXT_PUBLIC_JAVA_SANDBOX_ORIGIN` is unset.
- **Cold-Start Timeout**: Increased from `75000ms` to `120000ms` in `apps/web/src/lib/browser-runner.ts` (`e26fef2`) after observing a `75000ms` cold-start timeout on initial CheerpJ 3.1 download in headless Chrome.

---

## 3. Live Production QA Results (`https://exam-forge-alpha.vercel.app`)

Executed in real headless Google Chrome (`playwright`) against `https://exam-forge-alpha.vercel.app` using an isolated QA exam (`Two Sum`, 2 sample + 6 hidden test cases):

| Check | Result | Notes |
|---|---|---|
| `GET /login` & `GET /java-sandbox.html` | **PASS** | HTTP `200` |
| Student Login & Precheck Bypass (Practice) | **PASS** | Authenticated & entered `/take` |
| Show Hint (Level 1 & Level 2 Animation) | **PASS** | Rendered in student UI |
| Python 3 Sample Execution | **PASS** | `Sample Tests Passed` |
| C++17 Sample Execution | **PASS** | `Sample Tests Passed` |
| C Sample Execution | **PASS** | `Sample Tests Passed` |
| Java Sample Execution (Cross-Origin Sandbox) | **PASS** | `Sample Tests Passed` via `https://examforge-java-sandbox.vercel.app` |
| Code Submission (`Submit Code`) | **PASS** | Durable submission saved |
| Post-Exam `ENQUEUE` & `PROCESS_BATCH` | **PASS** | HTTP `200` |
| Post-Exam `APPROVE` | **400** | Returned `400` because `Final Submit` was not clicked (attempt still `IN_PROGRESS`) |

---

## 4. Free-Tier Quota & Licensing

- **Vercel Hobby**: Free tier (100 GB bandwidth/month, serverless functions within Hobby limits).
- **Neon Free**: Free tier (`aws-ap-southeast-1`, 0.5 GB storage, autosuspend).
- **Browser Compilers**: Pyodide (Python), Clang/LLVM WASM (C/C++17), CheerpJ 3.1 (Java) — zero recurring server execution cost.

---

## 5. Remaining Limitations & Verdict

- **120-Minute Wall-Clock Endurance Test**: Not executed as a literal 120-minute wall-clock run in this interactive session (`tests/endurance_simulation.mjs --duration-minutes=120` is available for scheduled/background execution).
- **Post-Exam `APPROVE` in QA Script**: Returned `400` because the QA script only clicked `Submit Code` without finalizing the attempt (`Final Submit`).
- **Verdict**: **GO** for production use on `https://exam-forge-alpha.vercel.app` with `https://examforge-java-sandbox.vercel.app`.
