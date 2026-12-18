# ExamForge Free Production Deployment Guide (No Docker)

Target Architecture:
- **Frontend**: Cloudflare Pages (or served via Nginx + Next.js on Oracle VM)
- **Backend / Realtime / Worker**: Oracle Cloud Always Free Ubuntu ARM64 VM (Native Node.js + PM2 + Nginx + Certbot)
- **Database**: Neon PostgreSQL (Free Tier with connection pooling)
- **Cache / Queue**: Redis on the Oracle VM (`redis-server`)

---

## 1. Neon PostgreSQL Setup, Pooling & Backups

1. Create a Neon project and database `examforge`.
2. Copy both connection strings from the Neon dashboard:
   - **Pooled URL** (`DATABASE_URL`): append `?sslmode=require&pgbouncer=true&connection_limit=15`
   - **Direct URL** (`DIRECT_URL`): `postgresql://...?sslmode=require` (used for `prisma db push` / migrations)
3. Push schema safely (never use `--force-reset` in production):
   ```bash
   DATABASE_URL="$DIRECT_URL" pnpm db:push
   pnpm db:generate
   ```
4. **Backup & Recovery**:
   ```bash
   # Backup
   pg_dump "$DIRECT_URL" --format=custom --no-owner --file="backups/examforge_$(date +%F_%H%M).dump"

   # Restore (to a fresh or staging database)
   pg_restore --dbname="$DIRECT_URL" --no-owner --clean --if-exists backups/examforge_YYYY-MM-DD_HHMM.dump
   ```

---

## 2. Oracle Cloud Always Free Ubuntu ARM64 VM Setup

1. Open ingress rules in Oracle Cloud VCN Security List for TCP ports **80** and **443** (and **22** for SSH).
2. SSH into the ARM64 Ubuntu VM and install native dependencies (no Docker):
   ```bash
   sudo apt update && sudo apt install -y curl git nginx certbot python3-certbot-nginx redis-server bubblewrap postgresql-client
   curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
   sudo apt install -y nodejs
   npm install -g pnpm pm2
   sudo systemctl enable --now redis-server
   ```
3. Clone & build:
   ```bash
   git clone <YOUR_GITHUB_REPO_URL> /opt/examforge
   cd /opt/examforge
   cp .env.production.example .env
   # Edit .env with real Neon URLs, domain, and openssl rand -base64 48 secrets
   pnpm install --frozen-lockfile
   pnpm --filter @exam/shared build
   pnpm --filter @exam/db build
   pnpm --filter @exam/realtime build
   pnpm --filter @exam/worker build
   pnpm --filter @exam/web build
   ```
4. Start & persist services with PM2:
   ```bash
   pm2 start ecosystem.config.cjs
   pm2 save
   pm2 startup
   ```
5. Configure Nginx & HTTPS:
   ```bash
   sudo cp deploy/nginx/examforge.conf /etc/nginx/sites-available/examforge
   sudo ln -s /etc/nginx/sites-available/examforge /etc/nginx/sites-enabled/examforge
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot --nginx -d exam.yourdomain.com
   ```

---

## 3. Cloudflare Pages Frontend Configuration

If hosting the Next.js frontend separately on Cloudflare Pages:
- **Build command**: `pnpm install --frozen-lockfile && pnpm --filter @exam/shared build && pnpm --filter @exam/db generate && pnpm --filter @exam/web build`
- **Environment variables**:
  - `NEXT_PUBLIC_APP_URL=https://your-site.pages.dev`
  - `NEXT_PUBLIC_REALTIME_URL=https://api.yourdomain.com`
  - Add `https://your-site.pages.dev` to `CORS_ORIGINS` on the Oracle VM.

---

## 4. Production Deployment Checklist

- [ ] `.env` secrets generated with `openssl rand -base64 48` (no placeholder secrets).
- [ ] `NODE_ENV=production` set in PM2 / environment.
- [ ] `CORS_ORIGINS` restricted to production HTTPS domain(s).
- [ ] Neon `DATABASE_URL` uses pooled endpoint with `sslmode=require`.
- [ ] `GET /api/health` returns `{"ok":true,"db":"connected","redis":"connected"}`.
- [ ] `GET /realtime-health` returns `{"ok":true,"service":"realtime"}`.
- [ ] HTTPS certificate active via Certbot auto-renew (`sudo certbot renew --dry-run`).
- [ ] Daily `pg_dump` backup cron configured.
