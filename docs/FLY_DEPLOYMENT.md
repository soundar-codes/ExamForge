# ExamForge Fly.io Deployment Guide (Singapore `sin`)

ExamForge splits deployment cleanly across:
- **Frontend & API (`apps/web`)**: Vercel
- **Database**: Neon PostgreSQL (Singapore)
- **Realtime (`apps/realtime`)**: Fly.io (`sin` region)
- **Code Execution & Background Worker (`apps/worker`)**: Fly.io (`sin` region)
- **Queue / PubSub**: Redis (e.g., Upstash Redis or managed Redis accessible from Vercel + Fly.io `sin`)

---

## 1. Prerequisites

Install and authenticate the Fly CLI:

```bash
curl -L https://fly.io/install.sh | sh
fly auth login
```

Create the two Fly apps (run once):

```bash
fly apps create examforge-realtime
fly apps create examforge-worker
```

---

## 2. Required Secrets & Environment Variables

### `examforge-realtime`

Set secrets using `fly secrets set -a examforge-realtime`:

```bash
fly secrets set -a examforge-realtime \
  REDIS_URL="rediss://:<password>@<redis-host>:<port>" \
  JWT_ACCESS_SECRET="<same-secret-as-vercel>" \
  CORS_ORIGINS="https://<your-vercel-domain>.vercel.app" \
  NEXT_PUBLIC_APP_URL="https://<your-vercel-domain>.vercel.app"
```

### `examforge-worker`

Set secrets using `fly secrets set -a examforge-worker`:

```bash
fly secrets set -a examforge-worker \
  DATABASE_URL="postgresql://<user>:<password>@<neon-sin-host>/<db>?sslmode=require" \
  DIRECT_URL="postgresql://<user>:<password>@<neon-sin-host>/<db>?sslmode=require" \
  REDIS_URL="rediss://:<password>@<redis-host>:<port>" \
  EXECUTION_DRIVER="local"
```

If `bubblewrap` (`bwrap`) is restricted by container/VM user-namespace policy, switch to Judge0:

```bash
fly secrets set -a examforge-worker \
  EXECUTION_DRIVER="judge0" \
  JUDGE0_URL="https://<your-judge0-instance>" \
  JUDGE0_AUTH_HEADER="X-Auth-Token" \
  JUDGE0_AUTH_TOKEN="<your-judge0-token>"
```

### Vercel (`apps/web`)

Ensure Vercel environment variables match:
- `DATABASE_URL` / `DIRECT_URL`: Neon PostgreSQL (Singapore)
- `REDIS_URL`: Same Redis instance used by `examforge-realtime` and `examforge-worker`
- `JWT_ACCESS_SECRET`: Same JWT secret used by `examforge-realtime`
- `NEXT_PUBLIC_REALTIME_URL`: `https://examforge-realtime.fly.dev`

---

## 3. Deploy to Fly.io

Run from the **repository root**:

```bash
# Deploy Realtime service
fly deploy -c deploy/fly/fly.realtime.toml --dockerfile deploy/fly/Dockerfile.realtime

# Deploy Worker service
fly deploy -c deploy/fly/fly.worker.toml --dockerfile deploy/fly/Dockerfile.worker
```

Ensure the worker machine stays running continuously (`min_machines_running = 1` / non-autoscaling):

```bash
fly scale count 1 -a examforge-worker
fly scale count 1 -a examforge-realtime
```

---

## 4. Post-Deployment Verification

1. **Realtime health check**:
   ```bash
   curl -fsS https://examforge-realtime.fly.dev/health
   # Expected: {"ok":true,"service":"realtime"}
   ```
2. **Worker driver & language check**:
   ```bash
   fly logs -a examforge-worker
   # Confirm: [worker] Startup language verification (local|judge0): { ... }
   ```
3. **Redis heartbeat check**:
   Confirm `worker:driver:status` is present in Redis (`TTL 180s`, refreshed every `60s`).
