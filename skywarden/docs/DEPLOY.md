# Deploying SkyWarden on the 2027 stack

| Layer | Service | Folder |
|---|---|---|
| Coding / code home | Claude Code, GitHub | this repo |
| Front end, hosting | Next.js on Vercel (root directory `skywarden/web`) | `web/` |
| Database, ORM | Supabase Postgres + Prisma | `web/prisma/schema.prisma` |
| Logins | Supabase Auth | `web/src/lib/supabase`, engine `verify_supabase_jwt` |
| Backend | Python engine on Railway (Docker, `skywarden/railway.json`) | `backend/` |
| Payments | Stripe Checkout + webhook (Pro = operator role) | `web/src/app/api/stripe` |
| Emails | Resend, sent when the engine reports an incident needing approval | `web/src/app/api/hooks/incident` |
| Analytics / errors | PostHog, Sentry | `web/src/components/PostHogProvider.tsx`, `web/sentry.*.ts` |
| Search | Search Console meta tag, `sitemap.xml`, `robots.txt` | `web/src/app` |
| AI models | Anthropic or OpenAI behind the engine's copilot | `backend/app/copilot.py` |

## Order of work

1. **Supabase.** Create a project. Copy URL, anon key, service-role key, JWT secret, and the pooled and direct DB URLs.
2. **Prisma.** In `skywarden/web`: copy `.env.example` to `.env`, fill the DB URLs, run `npx prisma db push`.
3. **Railway.** New service from this repo with root `skywarden` (uses `Dockerfile`). Add a volume at `/data` and set `SW_DATA_DIR=/data`. Set `SUPABASE_JWT_SECRET`, `SW_CORS_ORIGINS`, `SW_WEBHOOK_URL`, `SW_WEBHOOK_SECRET`, optional `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`. Set `SW_DEMO=1` to keep the lab. The engine keeps simulation state in memory, so run one replica.
4. **Vercel.** Import the repo, root directory `skywarden/web`, add the web variables, with `NEXT_PUBLIC_BACKEND_URL` pointing at Railway.
5. **Stripe.** Create a recurring price, set `STRIPE_PRICE_PRO`, add a webhook to `https://<site>/api/stripe/webhook` for `customer.subscription.created`, `.updated`, `.deleted`, and copy its signing secret.
6. **Resend.** Verify your sending domain, set `RESEND_API_KEY` and `ALERT_FROM_EMAIL`.
7. **First admin.** Sign up, open the dashboard once (creates the Profile), then in the Supabase SQL editor run:
   `update auth.users set raw_app_meta_data = raw_app_meta_data || '{"role":"admin"}' where email = 'you@example.com';`
   and `update "Profile" set role='admin' where email='you@example.com';`. Sign out and in again.
8. **PostHog, Sentry, Search Console.** Add keys, deploy, then add the site in Search Console using the HTML-tag method and put the token in `GOOGLE_SITE_VERIFICATION`.

## Notes

- The engine trusts `app_metadata.role` in the Supabase JWT. Only the service role can write it, users cannot edit it. A role change reaches the engine after the next sign-in (token refresh).
- Free accounts are analysts (read only). Active or trialing Stripe subscriptions make the user an operator; cancelling returns them to analyst. Admins are never downgraded.
- The browser talks to Railway directly (REST and WebSocket) with the Supabase access token. Keep `SW_CORS_ORIGINS` exact.
- Not covered here: Supabase row-level security (Prisma connects as the database owner and bypasses it, and the browser never queries Postgres directly).
