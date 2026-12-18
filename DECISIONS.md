# Architectural & Implementation Decisions

- **Monorepo**: Used `pnpm` workspaces (`apps/web`, `apps/realtime`, `apps/worker`, `packages/db`, `packages/shared`) with TypeScript.
- **Auth**: JWT access (15m) + refresh (7d) tokens stored in `httpOnly` cookies, `bcryptjs` for password hashing, `jose` for Edge-compatible JWT verification in Next.js middleware.
- **Single-session enforcement**: Stored `activeSessionId` on `User` (and in JWT `sid` claim) so logging in elsewhere invalidates prior sessions.
- **Code templates**: Stored at `GLOBAL`, `EXAM`, `QUESTION` scopes with `headCode`, `bodyCode`, `tailCode` and `{{function_name}}` variable substitution; most specific scope wins.
- **Test case auto-alignment**: Bulk CSV/JSON/ZIP uploads without explicit `isSample`/`isHidden` flags automatically mark the first 2 cases as sample and the rest as hidden.
- **Hidden test case isolation**: API responses for students explicitly `select` only non-hidden fields (`isHidden: false` for samples, and only verdict/runtime/marks for hidden results).
- **Analytics schema**: Planned as a dedicated `analytics` Postgres schema with read-only views and a read-only DB role `exam_analytics`.
