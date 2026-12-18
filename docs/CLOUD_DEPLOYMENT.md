# ExamForge Cloud Deployment & Oracle Migration Guide

## Target Architecture
- **Frontend & API**: Vercel (`vercel.json`)
- **Primary Database**: Oracle Autonomous Database / Oracle Database Free (`migrations/oracle/001_schema.sql`, `packages/db/src/oracle.ts`)
- **Background Worker (BullMQ)**: Railway (`apps/worker/Dockerfile`, `apps/worker/railway.json`) — never deploy persistent BullMQ workers as Vercel serverless functions.
- **Realtime Service (Socket.IO)**: Railway (`apps/realtime/Dockerfile`, `apps/realtime/railway.json`)
- **Redis**: Upstash (`rediss://...` via `REDIS_URL`)
- **Object Storage**: Cloudflare R2 (`STORAGE_ENDPOINT`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_BUCKET`)

## Oracle Migration Steps
1. Back up current PostgreSQL database: `pg_dump "$DATABASE_URL" -f backups/exam_platform_backup.sql`
2. Apply Oracle DDL schema: run `migrations/oracle/001_schema.sql` via SQLcl / SQL*Plus against Oracle Autonomous DB or Oracle Free.
3. Configure `ORACLE_USER`, `ORACLE_PASSWORD`, `ORACLE_CONNECT_STRING`, and `ORACLE_WALLET_DIR` in environment variables.
4. Install `oracledb` (`pnpm add -w oracledb`) and verify connectivity via `checkOracleHealth()`.
5. Keep PostgreSQL backup intact until Oracle row counts, transactions, and auth flows are verified.
