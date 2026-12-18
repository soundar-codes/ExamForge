# ExamForge – Online Examination & Assessment Platform

ExamForge is a full-stack online examination, coding assessment, and proctoring platform built for universities and technical institutions. It combines a LeetCode/HackerRank-style multi-language coding judge, MCQ/mixed assessments, real-time monitoring, strict server-enforced exam integrity, and a Computer Science student landing portal with live RSS tech intelligence.

## Key Features

- **Role-Based Portals**: Dedicated Admin, Teacher, and Student portals with JWT cookie authentication, single-active-session enforcement, forced first-login password change, and admin-managed password reset requests.
- **Sandboxed Coding Judge**: Isolated execution via `bubblewrap` + `prlimit` (or optional Judge0 driver) for **Python 3, C, C++17, Java, JavaScript (Node.js), and SQL (`sql.js`)**, featuring structured compiler/runtime diagnostics and Monaco Editor error markers.
- **Exam Integrity & Proctoring**: Server-authoritative countdown timers, NPTEL-style half-time final submission restriction, hidden test-case isolation, fullscreen/tab/focus monitoring, camera precheck & recovery persistence, and configurable violation limits.
- **Question Bank & Bulk Operations**: Searchable question bank, multi-section exams, DOCX/PDF/MD/CSV/XLSX/ZIP import, bulk Excel/CSV student import (initialized with temporary password `123456` and forced password change), alphabetical A–Z student sorting, and controlled result publication.
- **CS Student Portal & Feedback System**: Live RSS **Daily Tech Intelligence**, rotating **Daily CS Knowledge**, moderated **Share Feedback** testimonials, and private **Report an Issue / Anomaly** management.

## Technology Stack

- **Frontend**: Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4, Framer Motion, Monaco Editor, KaTeX
- **Realtime**: Socket.IO + Redis Adapter (`apps/realtime`)
- **Background Worker**: BullMQ + Redis + `bubblewrap` / `sql.js` (`apps/worker`)
- **Database**: PostgreSQL + Prisma ORM (`packages/db`)
- **Analytics**: Python ETL + DuckDB / dbt (`analytics/`)

## Directory Structure

```text
.
├── apps/
│   ├── web/          # Next.js 15 web application & API routes
│   ├── realtime/     # Socket.IO server for live exam events & monitoring
│   └── worker/       # BullMQ worker & sandboxed code execution drivers
├── packages/
│   ├── db/           # Prisma schema, client, and seed scripts
│   └── shared/       # Shared schemas, types, templates, and parsers
├── analytics/        # Analytics warehouse ETL & dbt models
├── deploy/           # Nginx reverse-proxy configuration
├── docs/             # Deployment guides & phase reports
├── scripts/          # Setup and one-time maintenance scripts
└── tests/            # Playwright & integration test suites
```

## Prerequisites

- **Node.js**: v22+ (tested on Node 24)
- **pnpm**: v10+ / v12+
- **PostgreSQL**: 15+
- **Redis**: 7+
- **Sandbox & Compilers (Linux)**: `bubblewrap` (`bwrap`), `gcc`, `g++`, `python3`, `openjdk-21+` (`javac` / `java`)

## Local Setup & Installation

1. **Install dependencies**:
   ```bash
   pnpm install --frozen-lockfile
   ```

2. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Update `.env` with your local PostgreSQL `DATABASE_URL`, `REDIS_URL`, and strong random secrets for `AUTH_SECRET`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET`.

3. **Initialize PostgreSQL & Redis** (Ubuntu native setup without Docker):
   ```bash
   bash scripts/dev-setup.sh
   ```

4. **Prisma setup & build**:
   ```bash
   pnpm db:generate
   pnpm db:push
   pnpm -r build
   ```
   *(Optional initial demo seed: `pnpm db:seed` — do not run destructive seeds against production data.)*

## Running the Platform

Start all three services (in separate terminals or via PM2):

```bash
# 1. Web app (port 3000)
pnpm --filter @exam/web start

# 2. Realtime service (port 3001)
pnpm --filter @exam/realtime start

# 3. Code execution worker
pnpm --filter @exam/worker start
```

For local hot-reload development:

```bash
pnpm dev
```

## Testing

End-to-end and integration tests live in `tests/`:

```bash
# Run with services running on :3000, :3001, Redis, and PostgreSQL
HEADLESS=1 node tests/coding_editor_redesign_e2e.mjs
HEADLESS=1 node tests/half_time_submit_e2e.mjs
HEADLESS=1 node tests/exam_hide_sidebar_e2e.mjs
HEADLESS=1 node tests/login_animation_e2e.mjs
HEADLESS=1 node tests/tech_landing_e2e.mjs
HEADLESS=1 node tests/final_feedback_fullwidth_e2e.mjs
```

## Deployment Overview

- Production deployment guides without Docker (Ubuntu ARM64/x64, PM2 `ecosystem.config.cjs`, Nginx `deploy/nginx/`, Neon PostgreSQL, Let's Encrypt) are documented in [docs/FREE_PRODUCTION_DEPLOYMENT.md](docs/FREE_PRODUCTION_DEPLOYMENT.md) and [docs/CLOUD_DEPLOYMENT.md](docs/CLOUD_DEPLOYMENT.md).
- Copy `.env.production.example` to `.env` on your server and replace all `CHANGE_ME` placeholders before starting PM2.

## Security Considerations

- **Never commit `.env` files, database dumps (`backups/*.sql`), or private keys.** Both `.env` and `backups/*.sql` are excluded via `.gitignore`.
- **Code Execution Isolation**: `LocalBwrapDriver` isolates network (`--unshare-net`), PIDs (`--unshare-pid`), and filesystem writes (`--ro-bind / /` with `/tmp/work` writable), and enforces CPU/file-size limits via `prlimit`. For untrusted multi-tenant production workloads at scale, use a dedicated unprivileged execution user/rootfs or an external Judge0 cluster (`EXECUTION_DRIVER=judge0`).
- **Hidden Test Cases & Results**: Hidden test inputs and expected outputs are stripped server-side before results reach Redis or browser clients, and unpublished exam results are blocked at the API layer.
