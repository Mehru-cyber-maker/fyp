# JobConnect — full-stack job portal

React + Tailwind client, Node/Express REST API (`/api/v1`), PostgreSQL. Built from the JobConnect documentation set
(PRD, SRS, UI/UX spec, architecture + DB design, REST API doc, security guide).

Roles: Guest, Job Seeker, Employer, Administrator. Admin cannot be created through public registration.

## Run locally

Requirements: Node 20+, PostgreSQL 16 (or Docker).

```bash
cd jobconnect
docker compose up -d db                  # or point DATABASE_URL at your own PostgreSQL
```
```bash
cd server && cp .env.example .env        # then edit .env: set ADMIN_EMAIL / ADMIN_PASSWORD (12+ chars), SEED_DEMO=true for sample data
npm install && npm run seed && npm run dev   # API on http://localhost:5000
```
```bash
cd client && npm install && npm run dev  # site on http://localhost:5173 (proxies /api to :5000)
```

Demo accounts (only with `SEED_DEMO=true`, fictional data): `seeker@demo.test`, `employer@demo.test`, `employer2@demo.test`,
password `Demo12345` (or `DEMO_PASSWORD`). The admin is the `ADMIN_EMAIL`/`ADMIN_PASSWORD` you set.

## Tests
```bash
cd server && TEST_DATABASE_URL=postgres://user:pass@localhost:5432/jobconnect_test npm test   # 21 API tests on a real PostgreSQL; the test DB schema is dropped and recreated
cd client && npm test && npm run build
```

## What is implemented (mapped to the SRS)
AUTH-01..09, SEEK-01..05, EMP-01..02, JOB-01..08, APP-01..06, SAVE-01..02, NOT-01..02, ADMIN-01..05, reports, audit log.
All endpoints in `05_REST_API_Documentation` exist under `/api/v1`, plus a few extras the UI needs:
`GET /seeker/dashboard`, `GET /employer/dashboard`, `GET /employer/jobs/:id`, `POST /employer/jobs/:id/archive`,
`GET /resumes/:id/download`, `POST /reports`, `GET /admin/categories`.

Pages: Home, Job search (filters/sort/pagination, state in URL), Job details, Companies, Sign in/Register/Forgot/Reset,
Seeker (dashboard, profile+resume, apply with review step, my applications, saved jobs), Employer (dashboard, company, post/edit job,
manage jobs, applicants with status changes), Admin (dashboard, users, job moderation, reports, categories, audit log), Notifications.

## Decisions and deviations from the docs
- **Sessions:** 15-minute JWT access token (kept in memory) + rotating, hashed, revocable refresh token in an HttpOnly cookie (path `/api/v1/auth`).
  In production the cookie is `SameSite=None; Secure`, so API and site must be served over HTTPS; a same-site custom domain for both is safer.
- **Moderation:** employer "Publish" goes to `PENDING_REVIEW` unless `AUTO_APPROVE_JOBS=true`. Editing is allowed only in Draft / Changes Requested / Rejected;
  to change a live job, close it and post a new one.
- **Resume storage:** files go to **local disk** (`UPLOAD_DIR`) with random names, type checked by magic bytes, 5 MB cap, served only through a permission-checked
  download route (owner, the employer who received it, admin). The docs recommend private cloud storage with signed URLs; swap `middleware/upload.js` and the download route for that in production
  (local disk does not survive most PaaS redeploys).
- **Company logo:** an https URL, not an upload.
- **Email:** no provider is configured. Password-reset links are written to the server log in development (`utils/mailer.js`). Email verification is not implemented
  (`email_verified_at` exists but is unused).
- **Database access:** parameterised SQL with `pg` (allowed by the architecture doc) instead of Prisma.
- **Extra tables/columns** beyond the doc: `password_resets`, `jobs.review_note`, `reports.admin_note/created_at`, `seeker_profiles.education/experience` (JSONB). Marked `ADDED` in `server/db/001_schema.sql`.
- One recruiter per company (`employer_profiles` allows many, but no invite flow).
- Search is `ILIKE` over title/description/company/skills (fine for demo scale; add full-text search/trigram indexes for large data).
- No virus scanning of uploads; no admin-created accounts UI (create admins with `npm run seed`).

## Security checklist implemented
bcrypt (cost 12) with uniform-time login, role + ownership checks on every protected route (404 for other users' records), suspended accounts blocked immediately,
Zod validation with strict (no mass-assignment) schemas, parameterised SQL, escaped LIKE input, whitelisted sort fields, capped pagination, Helmet, CORS allow-list,
rate limiting (auth: 30/15 min; global 300/min), JSON body limit, no stack traces in production, audit log for admin actions, user text rendered as plain text.
