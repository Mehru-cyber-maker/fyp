import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { query, tx } from '../db.js';
import { AppError, conflict, notFound, unprocessable } from '../errors.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { audit, notify } from '../utils/audit.js';
import { camel, created, ok, pageParams, paged } from '../utils/http.js';
import { JOB_CARD_SQL, JOB_FROM_SQL } from './publicJobs.js';

export const router = Router();
router.use(authenticate, requireRole('EMPLOYER', 'ADMIN'));

const text = (max, label = 'Value') => z.string().trim().max(max).refine((s) => !/[<>]/.test(s), `${label} cannot contain markup`);
const optText = (max) => text(max).optional().nullable().transform((v) => v || null);
const httpUrl = z.string().trim().max(300).url().refine((u) => /^https?:\/\//i.test(u), 'Must start with http:// or https://');

// ---------- company ----------
const companyFields = {
  name: text(120, 'Name').pipe(z.string().min(2, 'Company name is required')),
  website: httpUrl.optional().nullable().or(z.literal('').transform(() => null)),
  industry: optText(100), description: optText(4000), location: optText(100),
  logoUrl: httpUrl.optional().nullable().or(z.literal('').transform(() => null)),
};

async function employerProfile(user) {
  const { rows } = await query('SELECT * FROM employer_profiles WHERE user_id=$1', [user.id]);
  if (!rows[0]) throw new AppError(403, 'FORBIDDEN', 'Only employer accounts can use this endpoint');
  return rows[0];
}

router.get('/company', async (req, res) => {
  const ep = await employerProfile(req.user);
  if (!ep.company_id) throw notFound('Company profile');
  const c = (await query('SELECT * FROM companies WHERE id=$1', [ep.company_id])).rows[0];
  ok(res, camel(c));
});

router.post('/company', validate(z.object(companyFields).strict()), async (req, res) => {
  const ep = await employerProfile(req.user);
  if (ep.company_id) throw conflict('COMPANY_EXISTS', 'You already have a company profile');
  const b = req.valid.body;
  const c = await tx(async (cl) => {
    const row = (await cl.query(
      'INSERT INTO companies(name, website, industry, description, location, logo_url) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
      [b.name, b.website ?? null, b.industry, b.description, b.location, b.logoUrl ?? null])).rows[0];
    await cl.query('UPDATE employer_profiles SET company_id=$1 WHERE id=$2', [row.id, ep.id]);
    return row;
  });
  created(res, camel(c), 'Company created');
});

router.patch('/company', validate(z.object(companyFields).partial().strict()), async (req, res) => {
  const ep = await employerProfile(req.user);
  if (!ep.company_id) throw notFound('Company profile');
  const col = { name: 'name', website: 'website', industry: 'industry', description: 'description', location: 'location', logoUrl: 'logo_url' };
  const sets = [];
  const p = [];
  for (const [k, v] of Object.entries(req.valid.body)) { p.push(v); sets.push(`${col[k]}=$${p.length}`); }
  if (!sets.length) throw new AppError(400, 'VALIDATION_ERROR', 'Nothing to update');
  p.push(ep.company_id);
  const c = (await query(`UPDATE companies SET ${sets.join(', ')} WHERE id=$${p.length} RETURNING *`, p)).rows[0];
  ok(res, camel(c), 'Company updated');
});

// ---------- jobs ----------
const enums = {
  workplaceType: z.enum(['ONSITE', 'HYBRID', 'REMOTE']),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP', 'TEMPORARY']),
  experienceLevel: z.enum(['ENTRY', 'MID', 'SENIOR', 'LEAD']),
};
const money = z.number().int().min(0).max(100000000);
const skillList = z.array(z.union([
  text(60).pipe(z.string().min(1)),
  z.object({ name: text(60).pipe(z.string().min(1)), isRequired: z.boolean().default(true) }),
])).max(30);
const jobFields = {
  title: text(150, 'Title').pipe(z.string().min(3, 'Title is required (min 3 characters)')),
  categoryId: z.string().uuid().nullable().optional(),
  description: z.string().trim().min(20, 'Describe the role (min 20 characters)').max(10000).refine((s) => !/<\s*\/?\s*(script|iframe|object|embed)/i.test(s), 'Cannot contain markup'),
  location: optText(100),
  workplaceType: enums.workplaceType.nullable().optional(),
  employmentType: enums.employmentType.nullable().optional(),
  experienceLevel: enums.experienceLevel.nullable().optional(),
  salaryMin: money.nullable().optional(), salaryMax: money.nullable().optional(),
  salaryCurrency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code').nullable().optional(),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date').nullable().optional(),
  skills: skillList.optional(),
};
const salaryRule = (o, ctx) => {
  if (o.salaryMin != null && o.salaryMax != null && o.salaryMin > o.salaryMax) ctx.addIssue({ code: 'custom', path: ['salaryMin'], message: 'Minimum salary cannot exceed maximum' });
  if ((o.salaryMin != null || o.salaryMax != null) && o.salaryCurrency == null) ctx.addIssue({ code: 'custom', path: ['salaryCurrency'], message: 'Currency is required with a salary' });
};
const createJobSchema = z.object(jobFields).strict().superRefine(salaryRule);
const updateJobSchema = z.object(jobFields).partial().strict();

const EDITABLE = ['DRAFT', 'CHANGES_REQUESTED', 'REJECTED'];
const COLS = { title: 'title', categoryId: 'category_id', description: 'description', location: 'location', workplaceType: 'workplace_type',
  employmentType: 'employment_type', experienceLevel: 'experience_level', salaryMin: 'salary_min', salaryMax: 'salary_max', salaryCurrency: 'salary_currency', deadline: 'deadline' };

async function checkCategory(db, id) {
  if (!id) return;
  const ok1 = await db.query('SELECT 1 FROM job_categories WHERE id=$1 AND is_active', [id]);
  if (!ok1.rowCount) throw new AppError(400, 'VALIDATION_ERROR', 'Please correct the highlighted fields', { categoryId: 'Choose an active category' });
}
function checkDeadline(d) {
  if (d && d < new Date().toISOString().slice(0, 10)) throw new AppError(400, 'VALIDATION_ERROR', 'Please correct the highlighted fields', { deadline: 'Deadline cannot be in the past' });
}
async function setSkills(c, jobId, skills) {
  await c.query('DELETE FROM job_skills WHERE job_id=$1', [jobId]);
  for (const s of skills) {
    const sk = typeof s === 'string' ? { name: s, isRequired: true } : s;
    const r = await c.query('INSERT INTO skills(name) VALUES ($1) ON CONFLICT (lower(name)) DO UPDATE SET name=skills.name RETURNING id', [sk.name]);
    await c.query('INSERT INTO job_skills(job_id, skill_id, is_required) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [jobId, r.rows[0].id, sk.isRequired]);
  }
}
// Admin may act on any job (API doc: employer endpoints are employer-owner; SRS gives admin full job management).
async function ownedJob(req, id, db = { query }) {
  const p = [id];
  let sql = 'SELECT * FROM jobs WHERE id=$1';
  if (req.user.role !== 'ADMIN') { p.push(req.user.id); sql += ' AND employer_user_id=$2'; }
  const j = (await db.query(sql + ' FOR UPDATE', p)).rows[0];
  if (!j) throw notFound('Job'); // 404 for other employers' jobs: do not reveal existence
  return j;
}
const loadJob = async (id) => camel((await query(
  `SELECT ${JOB_CARD_SQL}, j.description, j.review_note, j.created_at, j.updated_at, j.category_id ${JOB_FROM_SQL} WHERE j.id=$1`, [id])).rows[0]);

router.get('/jobs', validate(z.object({
  status: z.enum(['DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'CHANGES_REQUESTED', 'REJECTED', 'CLOSED', 'EXPIRED', 'ARCHIVED']).optional(),
  page: z.any().optional(), limit: z.any().optional(),
}), 'query'), async (req, res) => {
  const { page, limit, offset } = pageParams(req.valid.query);
  const p = [req.user.id];
  // ARCHIVED jobs are hidden from the normal list unless asked for explicitly.
  let w = 'j.employer_user_id=$1';
  if (req.valid.query.status) { p.push(req.valid.query.status); w += ` AND j.status=$${p.length}`; } else w += " AND j.status <> 'ARCHIVED'";
  const total = (await query(`SELECT count(*) FROM jobs j WHERE ${w}`, p)).rows[0].count;
  const rows = (await query(
    `SELECT ${JOB_CARD_SQL}, j.review_note, j.created_at, j.updated_at,
       (SELECT count(*) FROM applications a WHERE a.job_id=j.id)::int AS application_count,
       (j.status='PUBLISHED' AND j.deadline < current_date) AS is_expired
     ${JOB_FROM_SQL} WHERE ${w} ORDER BY j.updated_at DESC LIMIT ${limit} OFFSET ${offset}`, p)).rows;
  ok(res, paged(rows, page, limit, total));
});

router.get('/jobs/:jobId', async (req, res) => {
  const j = await ownedJob(req, req.params.jobId);
  ok(res, await loadJob(j.id));
});

router.post('/jobs', validate(createJobSchema), async (req, res) => {
  const ep = await employerProfile(req.user);
  if (!ep.company_id) throw unprocessable('COMPANY_REQUIRED', 'Create your company profile before posting a job');
  const b = req.valid.body;
  await checkCategory({ query }, b.categoryId);
  checkDeadline(b.deadline);
  const id = await tx(async (c) => {
    const cols = ['company_id', 'employer_user_id'];
    const vals = [ep.company_id, req.user.id];
    for (const [k, col] of Object.entries(COLS)) if (b[k] !== undefined) { cols.push(col); vals.push(b[k]); }
    const row = (await c.query(`INSERT INTO jobs(${cols.join(',')}) VALUES (${vals.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, vals)).rows[0];
    if (b.skills) await setSkills(c, row.id, b.skills);
    return row.id;
  });
  created(res, await loadJob(id), 'Job draft created');
});

router.patch('/jobs/:jobId', validate(updateJobSchema), async (req, res) => {
  const b = req.valid.body;
  await tx(async (c) => {
    const j = await ownedJob(req, req.params.jobId, c);
    if (!EDITABLE.includes(j.status)) throw unprocessable('JOB_NOT_EDITABLE', `A job in status ${j.status} cannot be edited. Close it and post a new one.`);
    const merged = { salaryMin: j.salary_min, salaryMax: j.salary_max, salaryCurrency: j.salary_currency, ...b };
    if (merged.salaryMin != null && merged.salaryMax != null && merged.salaryMin > merged.salaryMax)
      throw new AppError(400, 'VALIDATION_ERROR', 'Please correct the highlighted fields', { salaryMin: 'Minimum salary cannot exceed maximum' });
    if (b.categoryId !== undefined) await checkCategory(c, b.categoryId);
    if (b.deadline !== undefined) checkDeadline(b.deadline);
    const sets = [];
    const p = [];
    for (const [k, col] of Object.entries(COLS)) if (b[k] !== undefined) { p.push(b[k]); sets.push(`${col}=$${p.length}`); }
    // Editing a job after feedback returns it to the draft state so it must be re-submitted for review.
    if (j.status !== 'DRAFT') sets.push("status='DRAFT'");
    if (sets.length) { p.push(j.id); await c.query(`UPDATE jobs SET ${sets.join(', ')}, updated_at=now() WHERE id=$${p.length}`, p); }
    if (b.skills) await setSkills(c, j.id, b.skills);
  });
  ok(res, await loadJob(req.params.jobId), 'Job updated');
});

router.post('/jobs/:jobId/publish', async (req, res) => {
  const status = await tx(async (c) => {
    const j = await ownedJob(req, req.params.jobId, c);
    if (!['DRAFT', 'CHANGES_REQUESTED'].includes(j.status)) throw unprocessable('INVALID_STATE', `A job in status ${j.status} cannot be published`);
    const missing = {};
    if (!j.category_id) missing.categoryId = 'Choose a category';
    if (!j.location) missing.location = 'Location is required';
    if (!j.employment_type) missing.employmentType = 'Employment type is required';
    if (!j.workplace_type) missing.workplaceType = 'Workplace type is required';
    if (j.deadline && j.deadline < new Date().toISOString().slice(0, 10)) missing.deadline = 'Deadline is in the past';
    if (Object.keys(missing).length) throw new AppError(400, 'VALIDATION_ERROR', 'Please complete the job before publishing', missing);
    const next = config.autoApproveJobs || req.user.role === 'ADMIN' ? 'PUBLISHED' : 'PENDING_REVIEW';
    await c.query(`UPDATE jobs SET status=$1, review_note=NULL, published_at=CASE WHEN $1='PUBLISHED' THEN now() ELSE published_at END, updated_at=now() WHERE id=$2`, [next, j.id]);
    await audit(c, req.user.id, 'JOB_SUBMITTED', 'job', j.id, { status: next });
    return next;
  });
  ok(res, { id: req.params.jobId, status }, status === 'PUBLISHED' ? 'Job published' : 'Job submitted for review');
});

router.post('/jobs/:jobId/close', validate(z.object({ reason: optText(500) }).optional().default({})), async (req, res) => {
  await tx(async (c) => {
    const j = await ownedJob(req, req.params.jobId, c);
    if (j.status !== 'PUBLISHED') throw unprocessable('INVALID_STATE', 'Only published jobs can be closed');
    await c.query("UPDATE jobs SET status='CLOSED', updated_at=now() WHERE id=$1", [j.id]);
    await audit(c, req.user.id, 'JOB_CLOSED', 'job', j.id, { reason: req.valid.body.reason ?? null });
  });
  ok(res, { id: req.params.jobId, status: 'CLOSED' }, 'Job closed');
});

router.post('/jobs/:jobId/archive', async (req, res) => {
  await tx(async (c) => {
    const j = await ownedJob(req, req.params.jobId, c);
    if (['PUBLISHED', 'PENDING_REVIEW'].includes(j.status)) throw unprocessable('INVALID_STATE', 'Close the job before archiving it');
    await c.query("UPDATE jobs SET status='ARCHIVED', updated_at=now() WHERE id=$1", [j.id]);
  });
  ok(res, { id: req.params.jobId, status: 'ARCHIVED' }, 'Job archived');
});

// ---------- applicants ----------
router.get('/jobs/:jobId/applications', validate(z.object({
  status: z.enum(['SUBMITTED', 'UNDER_REVIEW', 'SHORTLISTED', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED', 'WITHDRAWN']).optional(),
  page: z.any().optional(), limit: z.any().optional(),
}), 'query'), async (req, res) => {
  const j = await ownedJob(req, req.params.jobId);
  const { page, limit, offset } = pageParams(req.valid.query);
  const p = [j.id];
  let w = 'a.job_id=$1';
  if (req.valid.query.status) { p.push(req.valid.query.status); w += ` AND a.status=$${p.length}`; }
  const total = (await query(`SELECT count(*) FROM applications a WHERE ${w}`, p)).rows[0].count;
  const rows = (await query(
    `SELECT a.id, a.status, a.applied_at, a.updated_at, a.cover_letter, a.resume_id,
       sp.full_name, u.email, sp.phone, sp.location, sp.headline,
       COALESCE((SELECT json_agg(s.name ORDER BY s.name) FROM seeker_skills ss JOIN skills s ON s.id=ss.skill_id WHERE ss.seeker_profile_id=sp.id), '[]') AS skills
     FROM applications a JOIN users u ON u.id=a.applicant_user_id JOIN seeker_profiles sp ON sp.user_id=u.id
     WHERE ${w} ORDER BY a.applied_at DESC LIMIT ${limit} OFFSET ${offset}`, p)).rows;
  ok(res, { job: { id: j.id, title: j.title }, ...paged(rows, page, limit, total) });
});

router.get('/dashboard', async (req, res) => {
  const [jobs, apps, recent] = await Promise.all([
    query('SELECT status, count(*)::int AS n FROM jobs WHERE employer_user_id=$1 GROUP BY status', [req.user.id]),
    query(`SELECT a.status, count(*)::int AS n FROM applications a JOIN jobs j ON j.id=a.job_id WHERE j.employer_user_id=$1 GROUP BY a.status`, [req.user.id]),
    query(`SELECT a.id, a.status, a.applied_at, a.job_id, j.title AS job_title, sp.full_name FROM applications a JOIN jobs j ON j.id=a.job_id
           JOIN seeker_profiles sp ON sp.user_id=a.applicant_user_id WHERE j.employer_user_id=$1 ORDER BY a.applied_at DESC LIMIT 8`, [req.user.id]),
  ]);
  ok(res, camel({
    jobsByStatus: Object.fromEntries(jobs.rows.map((r) => [r.status, r.n])),
    applicationsByStatus: Object.fromEntries(apps.rows.map((r) => [r.status, r.n])),
    totalApplications: apps.rows.reduce((s, r) => s + r.n, 0), recentApplications: recent.rows,
  }));
});

// Status updates live here because the API contract places them under /employer/applications.
const TRANSITIONS = {
  SUBMITTED: ['UNDER_REVIEW', 'REJECTED'],
  UNDER_REVIEW: ['SHORTLISTED', 'REJECTED'],
  SHORTLISTED: ['INTERVIEW', 'REJECTED'],
  INTERVIEW: ['OFFER', 'REJECTED'],
  OFFER: ['HIRED', 'REJECTED'],
};
export { TRANSITIONS };

router.patch('/applications/:applicationId/status', validate(z.object({
  status: z.enum(['UNDER_REVIEW', 'SHORTLISTED', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED']),
  note: optText(1000),
}).strict()), async (req, res) => {
  const { status, note } = req.valid.body;
  const out = await tx(async (c) => {
    const p = [req.params.applicationId];
    let sql = 'SELECT a.*, j.title, j.employer_user_id FROM applications a JOIN jobs j ON j.id=a.job_id WHERE a.id=$1';
    if (req.user.role !== 'ADMIN') { p.push(req.user.id); sql += ' AND j.employer_user_id=$2'; }
    const a = (await c.query(sql + ' FOR UPDATE OF a', p)).rows[0];
    if (!a) throw notFound('Application');
    if (!(TRANSITIONS[a.status] || []).includes(status))
      throw unprocessable('INVALID_STATUS_TRANSITION', `Cannot move an application from ${a.status} to ${status}`);
    await c.query('UPDATE applications SET status=$1, updated_at=now() WHERE id=$2', [status, a.id]);
    await c.query('INSERT INTO application_status_history(application_id, changed_by_user_id, old_status, new_status, note) VALUES ($1,$2,$3,$4,$5)', [a.id, req.user.id, a.status, status, note]);
    await notify(c, a.applicant_user_id, 'APPLICATION_STATUS', 'Application update', `Your application for "${a.title}" is now ${status.replace('_', ' ').toLowerCase()}.`, 'application', a.id);
    return { id: a.id, status, previousStatus: a.status };
  });
  ok(res, out, 'Application status updated');
});
