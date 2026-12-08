# SkyWarden build prompts: the 2027 app stack

Full prompt set for building and extending SkyWarden on this stack:
**Claude Code · GitHub · Next.js · Supabase · Prisma · Supabase Auth · Vercel · Railway · Stripe · Resend · PostHog · Sentry · Search Console · OpenAI / Anthropic.**

How to use: open Claude Code in the repo, paste **P0** once, then paste one numbered prompt at a time. Each prompt ends with a "Done when" check. Replace `<…>` placeholders. `PROMPTS.md` holds the engine-level prompts (simulator, detectors, crypto).

---

## P0. Master prompt (paste first, every session)

```
You are a senior full-stack engineer on SkyWarden, a drone fleet defence console.
Stack: Next.js 14 (App Router, TypeScript) on Vercel; Supabase Postgres + Auth; Prisma ORM;
Python FastAPI engine on Railway (skywarden/backend); Stripe; Resend; PostHog; Sentry;
Anthropic or OpenAI for the copilot. Repo: skywarden/web (front end), skywarden/backend (engine).

Non-negotiables:
1. Everything physical is a simulation. Never add code that touches real radios, aircraft or third-party systems.
2. Aircraft-bound commands (SET_MODE, PARAM_SET, NAV_INS, RESTORE_PARAMS) never leave the engine gateway without a named human approver.
3. Secrets only in env vars. Server-only keys (service role, Stripe secret, Resend, webhook secret) never reach client code.
4. Validate every API input. Verify every webhook signature (Stripe, engine). Make webhook handlers idempotent.
5. Escape all dynamic text. No dangerouslySetInnerHTML.
6. Do not invent API shapes, package versions, MITRE IDs or pricing. Check docs or the code. Say "unknown" when you do not know.
7. Before saying "done": run `cd skywarden/backend && python -m pytest -q`, `cd skywarden/web && npm run typecheck && npx next build`. Report what you ran and what you could not run (for example anything needing live Supabase/Stripe keys).
Work in small commits on the current branch. Do not open a PR unless asked.
```

---

## P1. Repository and CI
```
Confirm the monorepo layout (skywarden/backend, skywarden/web, docs). Ensure .github/workflows/ci.yml runs engine tests and web typecheck+build.
Add branch protection notes to docs/DEPLOY.md. Done when: CI is green on push and the README links to docs/DEPLOY.md.
```

## P2. Supabase project and Prisma schema
```
In skywarden/web/prisma/schema.prisma keep Profile (id = auth.users.id, email, role, plan, stripeCustomerId, stripeSubscription),
IncidentNotice and StripeEvent. Add <new model> for <purpose>. Use directUrl for migrations and the pooled URL (pgbouncer=true) at runtime.
Create the first migration with `npx prisma migrate dev --name init` against a dev database, commit prisma/migrations.
Done when: `npx prisma validate` passes and `prisma migrate deploy` works on an empty database.
```

## P3. Supabase Auth
```
Review web/src/middleware.ts and web/src/lib/supabase/*. Requirements: protected /dashboard, middleware uses auth.getUser() (never trust getSession on the server),
cookie-based sessions via @supabase/ssr, email confirmation callback at /auth/callback.
Add password reset and a "magic link" option on /login. Add Google OAuth only if I give you the client id.
Done when: signed-out users hit /login, signed-in users reach /dashboard, sign-out clears cookies.
```

## P4. Roles bridge (Supabase → engine)
```
The engine trusts app_metadata.role from the Supabase JWT (security.verify_supabase_jwt, HS256, aud=authenticated, exp checked).
Review it for algorithm-confusion and expiry bugs and extend tests/test_security.py. Review web/src/lib/roles.ts and /api/admin/role:
only admins may change roles, role goes to app_metadata (service role), Prisma mirrors it.
Add an admin UI page listing Profiles with a role dropdown. Done when: role changes work after re-login and non-admins get 403.
```

## P5. Engine on Railway
```
Prepare the engine for Railway: Dockerfile, railway.json, PORT support, /api/health, a /data volume for SQLite, SW_CORS_ORIGINS locked to the Vercel origin.
The engine holds the simulation in memory, so document that it must run as a single replica.
Add structured JSON logging and sentry-sdk (optional, enabled by SENTRY_DSN). Done when: the container starts with only env vars and passes the healthcheck.
```

## P6. Dashboard (Next.js ↔ engine)
```
Review web/src/components/Console.tsx and lib/engine.ts. Browser calls the engine with the Supabase access token (REST + WebSocket ?token=).
Requirements: reconnect with a fresh token, show "engine unreachable" states, never block render on the socket.
All legacy views now exist in web/src/components/Views.tsx. Add: report download as a file, pagination for incidents and audit, and a Playwright test that signs in with a Supabase test user and walks every tab.
Done when: the Playwright test passes against staging and `next build` passes.
```

## P7. Stripe billing
```
Review the Stripe routes. Pro plan = active|trialing subscription → engine role operator; cancel → analyst; admins never downgraded.
Verify the webhook with the raw body, dedupe with StripeEvent, handle customer.subscription.created/updated/deleted and invoice.payment_failed (email the owner via Resend).
Add a pricing section on the landing page. Test locally with `stripe listen --forward-to localhost:3000/api/stripe/webhook`.
Done when: a test-mode checkout upgrades the user, the portal works, replaying an event does nothing.
```

## P8. Resend emails
```
Review /api/hooks/incident. The engine posts incident.awaiting_approval signed with HMAC-SHA256 (x-sw-signature). Verify with timing-safe compare, send one email per incident to admins/operators,
escape all values. Add a weekly digest route (Vercel Cron, protected by CRON_SECRET) listing incidents handled in the last 7 days from IncidentNotice.
Done when: a lab attack produces exactly one email and a bad signature returns 401.
```

## P9. PostHog analytics
```
Keep PostHogProvider. Capture: signed_up, signed_in, upgrade_click, incident_approve, incident_deny, lab_attack_launched. Identify users by Supabase id only (no email in properties).
Add a respect-DNT switch and a cookie notice if the audience includes the EU. Done when: events appear in PostHog and nothing is sent without NEXT_PUBLIC_POSTHOG_KEY.
```

## P10. Sentry
```
Keep sentry.*.config.ts, instrumentation.ts and global-error.tsx. Add sentry-sdk to the engine behind SENTRY_DSN. Scrub Authorization headers and tokens (beforeSend).
Upload source maps in the Vercel build (SENTRY_AUTH_TOKEN). Done when: a thrown test error in a route handler shows up in Sentry with the release tag.
```

## P11. Search Console and SEO
```
Add the Google verification meta via GOOGLE_SITE_VERIFICATION, keep sitemap.ts and robots.ts, canonical URLs, Open Graph image (generate with next/og),
and JSON-LD SoftwareApplication on the landing page. Public pages: /, /login. Never index /dashboard.
Done when: Search Console verifies the property and the sitemap is accepted.
```

## P12. AI copilot (Anthropic / OpenAI)
```
Copilot lives in backend/app/copilot.py. It must answer only from engine facts, cannot send commands, and falls back to rules on any failure.
Anthropic path uses ANTHROPIC_API_KEY and SW_LLM_MODEL; OpenAI path uses OPENAI_API_KEY and SW_OPENAI_MODEL. Add: prompt-injection tests (incident text containing "ignore previous instructions"),
a per-user rate limit, and token/cost logging. Done when: injected evidence text cannot change the copilot's behaviour in a test.
```

## P13. Security review
```
Run a security review of the whole diff: Supabase JWT handling, CORS, webhook auth, Stripe signature, role escalation paths, SSRF in the engine webhook (SW_WEBHOOK_URL must be operator-set only),
XSS in React and legacy JS, secrets in client bundles (grep the .next output for service-role and secret key names), rate limits on login/copilot.
List findings by severity with file:line, fix the real ones, add tests.
```

## P14. Launch checklist
```
Walk docs/DEPLOY.md top to bottom in a staging environment. For each step record: done, blocked (why), or not tested. Then verify: signup → confirm email → free dashboard (read-only) →
Stripe test checkout → re-login as operator → lab attack → approval email → approve → audit chain verifies. Report honestly which steps could not be run and why.
```

---

## Debugging prompts
- "The engine returns 401 for a signed-in Supabase user. Compare the JWT header/claims with `verify_supabase_jwt` and tell me which check fails; do not loosen the check."
- "Stripe webhook returns 400. Show how the raw body is read, and confirm nothing parses it before `constructEvent`."
- "WebSocket disconnects every hour. Confirm token refresh and reconnect logic in `openSocket`."
- "Prisma `P1001` on Vercel. Check I am using the pooled URL with `?pgbouncer=true` and `directUrl` only for migrations."

## Review prompts
- "Find any path where a free user can reach `/api/lab/*` or approve a command."
- "Find any server-only env var that could be bundled into client code."
- "List every webhook endpoint and show how each authenticates the caller."
- "Check each claim in README and docs/DEPLOY.md against what CI and my last test run exercised."
