# Phase 5.1 Authentication Report

## Password Management
- **Change Password** (`POST /api/auth/change-password`, `/change-password`): Requires `currentPassword` (unless `mustChangePassword === true` or Google-only user), validates strength (`>= 8` chars, letters + number/symbol), confirms match, hashes with `bcryptjs` (cost 12), clears `mustChangePassword`, rotates `activeSessionId`, issues new `httpOnly` JWT cookies, and logs `CHANGE_PASSWORD` in `AuditLog`.
- **First-Login Enforcement**: [student/layout.tsx](file:///home/soundar/Exam%20Platform/apps/web/src/app/student/layout.tsx) and [teacher/layout.tsx](file:///home/soundar/Exam%20Platform/apps/web/src/app/teacher/layout.tsx) redirect users with `mustChangePassword === true` to `/change-password`.
- **Forgot & Reset Password** (`POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `/forgot-password`, `/reset-password`): Generates 32-byte token, stores SHA-256 `tokenHash` with 15-minute expiry, invalidates active sessions on reset, and logs `FORGOT_PASSWORD_REQUEST` / `RESET_PASSWORD`.
- **Distributed Rate Limiting**: [rate-limit.ts](file:///home/soundar/Exam%20Platform/apps/web/src/lib/rate-limit.ts) uses Redis (`INCR` + `PEXPIRE`) with in-memory fallback.

## Continue with Google (OAuth 2.0 / OIDC)
- **Endpoints**: [google/route.ts](file:///home/soundar/Exam%20Platform/apps/web/src/app/api/auth/google/route.ts) and [google/callback/route.ts](file:///home/soundar/Exam%20Platform/apps/web/src/app/api/auth/google/callback/route.ts).
- **Flow**: Authorization Code with PKCE (`S256`), `state` and `nonce` stored in `httpOnly` cookies, ID token verified against Google JWKS (`https://www.googleapis.com/oauth2/v3/certs`) checking `iss`, `aud`, `nonce`, and `email_verified === true`.
- **Security**: Never asks for or stores a Google password. Never auto-grants `ADMIN`/`TEACHER`. Prevents unsafe email-only takeover of existing `local` password accounts (`google_link_required`).
- **Configuration Status**: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are not set in `.env` on this development host; clicking **Continue with Google** redirects cleanly to `/login?error=google_not_configured` (never fakes OAuth success). Documented in [.env.example](file:///home/soundar/Exam%20Platform/.env.example).
