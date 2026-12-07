-- JobConnect schema (from 04_System_Architecture_and_Database_Design). PostgreSQL 13+.
-- Additions beyond the documented table list are marked "ADDED".
CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('SEEKER','EMPLOYER','ADMIN')),
  account_status text NOT NULL DEFAULT 'ACTIVE' CHECK (account_status IN ('ACTIVE','SUSPENDED')),
  email_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));

CREATE TABLE seeker_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  headline text, phone text, location text, bio text, profile_photo_url text,
  education jsonb NOT NULL DEFAULT '[]',   -- ADDED: UI spec lists education/work sections, no table in doc
  experience jsonb NOT NULL DEFAULT '[]',  -- ADDED
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL, website text, industry text, description text, logo_url text, location text,
  verification_status text NOT NULL DEFAULT 'UNVERIFIED' CHECK (verification_status IN ('UNVERIFIED','VERIFIED','REJECTED')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE employer_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  company_id uuid REFERENCES companies(id),
  contact_name text NOT NULL, job_title text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE job_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE, description text, is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  employer_user_id uuid NOT NULL REFERENCES users(id),
  category_id uuid REFERENCES job_categories(id),
  title text NOT NULL, description text NOT NULL, location text,
  workplace_type text CHECK (workplace_type IN ('ONSITE','HYBRID','REMOTE')),
  employment_type text CHECK (employment_type IN ('FULL_TIME','PART_TIME','CONTRACT','INTERNSHIP','TEMPORARY')),
  experience_level text CHECK (experience_level IN ('ENTRY','MID','SENIOR','LEAD')),
  salary_min integer CHECK (salary_min >= 0), salary_max integer CHECK (salary_max >= 0),
  salary_currency text,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PENDING_REVIEW','PUBLISHED','CHANGES_REQUESTED','REJECTED','CLOSED','EXPIRED','ARCHIVED')),
  review_note text,                         -- ADDED: admin reason shown to employer
  deadline date, published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (salary_min IS NULL OR salary_max IS NULL OR salary_min <= salary_max)
);
CREATE INDEX jobs_status_idx ON jobs (status, published_at DESC);
CREATE INDEX jobs_category_idx ON jobs (category_id);
CREATE INDEX jobs_location_idx ON jobs (lower(location));
CREATE INDEX jobs_employment_idx ON jobs (employment_type);
CREATE INDEX jobs_employer_idx ON jobs (employer_user_id);
CREATE INDEX jobs_company_idx ON jobs (company_id);

CREATE TABLE skills (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL);
CREATE UNIQUE INDEX skills_name_uq ON skills (lower(name));
CREATE TABLE seeker_skills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seeker_profile_id uuid NOT NULL REFERENCES seeker_profiles(id) ON DELETE CASCADE,
  skill_id uuid NOT NULL REFERENCES skills(id), skill_level text,
  UNIQUE (seeker_profile_id, skill_id)
);
CREATE TABLE job_skills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  skill_id uuid NOT NULL REFERENCES skills(id), is_required boolean NOT NULL DEFAULT true,
  UNIQUE (job_id, skill_id)
);

CREATE TABLE resumes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_name text NOT NULL, storage_key text NOT NULL, mime_type text NOT NULL, file_size integer NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX resumes_one_default_uq ON resumes (user_id) WHERE is_default;

CREATE TABLE applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES jobs(id),
  applicant_user_id uuid NOT NULL REFERENCES users(id),
  resume_id uuid NOT NULL REFERENCES resumes(id),
  cover_letter text,
  status text NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','UNDER_REVIEW','SHORTLISTED','INTERVIEW','OFFER','HIRED','REJECTED','WITHDRAWN')),
  applied_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, applicant_user_id)
);
CREATE INDEX applications_applicant_idx ON applications (applicant_user_id, applied_at DESC);
CREATE INDEX applications_job_idx ON applications (job_id, status);

CREATE TABLE application_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  changed_by_user_id uuid NOT NULL REFERENCES users(id),
  old_status text, new_status text NOT NULL, note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE saved_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, job_id)
);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL, title text NOT NULL, message text NOT NULL,
  related_entity_type text, related_entity_id uuid,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, is_read, created_at DESC);

CREATE TABLE reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_user_id uuid NOT NULL REFERENCES users(id),
  target_type text NOT NULL CHECK (target_type IN ('JOB','USER')),
  target_id uuid NOT NULL, reason text NOT NULL, details text,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','REVIEWED','ACTIONED','DISMISSED')),
  admin_note text,                          -- ADDED: PATCH /admin/reports takes adminNote
  reviewed_by_user_id uuid REFERENCES users(id), reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()   -- ADDED
);

CREATE TABLE refresh_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE password_resets (              -- ADDED: needed by forgot/reset endpoints
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES users(id),
  action text NOT NULL, entity_type text, entity_id uuid, details jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_idx ON audit_logs (created_at DESC);
