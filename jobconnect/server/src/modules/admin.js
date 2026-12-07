import { Router } from 'express';
import { z } from 'zod';
import { query, tx } from '../db.js';
import { AppError, notFound, unprocessable } from '../errors.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { audit, notify } from '../utils/audit.js';
import { camel, created, likeEscape, ok, pageParams, paged } from '../utils/http.js';

export const router = Router();
router.use(authenticate, requireRole('ADMIN'));
const pg = z.any().optional();

router.get('/dashboard', async (_req, res) => {
  const [users, jobs, apps, reports, pending] = await Promise.all([
    query('SELECT role, count(*)::int AS n FROM users GROUP BY role'),
    query('SELECT status, count(*)::int AS n FROM jobs GROUP BY status'),
    query('SELECT count(*)::int AS n FROM applications'),
    query("SELECT count(*)::int AS n FROM reports WHERE status='OPEN'"),
    query("SELECT count(*)::int AS n FROM jobs WHERE status='PENDING_REVIEW'"),
  ]);
  ok(res, {
    usersByRole: Object.fromEntries(users.rows.map((r) => [r.role, r.n])),
    jobsByStatus: Object.fromEntries(jobs.rows.map((r) => [r.status, r.n])),
    totalApplications: apps.rows[0].n, openReports: reports.rows[0].n, pendingJobs: pending.rows[0].n,
  });
});

router.get('/users', validate(z.object({
  q: z.string().trim().max(100).optional(), role: z.enum(['SEEKER', 'EMPLOYER', 'ADMIN']).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(), page: pg, limit: pg,
}), 'query'), async (req, res) => {
  const f = req.valid.query;
  const { page, limit, offset } = pageParams(f);
  const where = ['1=1'];
  const p = [];
  if (f.q) { p.push(`%${likeEscape(f.q)}%`); where.push(`(u.email ILIKE $${p.length} OR COALESCE(sp.full_name, ep.contact_name) ILIKE $${p.length})`); }
  if (f.role) { p.push(f.role); where.push(`u.role=$${p.length}`); }
  if (f.status) { p.push(f.status); where.push(`u.account_status=$${p.length}`); }
  const from = 'FROM users u LEFT JOIN seeker_profiles sp ON sp.user_id=u.id LEFT JOIN employer_profiles ep ON ep.user_id=u.id LEFT JOIN companies c ON c.id=ep.company_id';
  const w = where.join(' AND ');
  const total = (await query(`SELECT count(*) ${from} WHERE ${w}`, p)).rows[0].count;
  const rows = (await query(
    `SELECT u.id, u.email, u.role, u.account_status, u.created_at, COALESCE(sp.full_name, ep.contact_name) AS full_name, c.name AS company_name
     ${from} WHERE ${w} ORDER BY u.created_at DESC LIMIT ${limit} OFFSET ${offset}`, p)).rows;
  ok(res, paged(rows, page, limit, total));
});

router.patch('/users/:userId/status', validate(z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED']), reason: z.string().trim().min(3, 'A reason is required').max(500),
}).strict()), async (req, res) => {
  const { status, reason } = req.valid.body;
  if (req.params.userId === req.user.id) throw unprocessable('INVALID_STATE', 'You cannot change your own account status');
  const u = await tx(async (c) => {
    const t = (await c.query('SELECT id, role FROM users WHERE id=$1 FOR UPDATE', [req.params.userId])).rows[0];
    if (!t) throw notFound('User');
    if (t.role === 'ADMIN') throw unprocessable('INVALID_STATE', 'Administrator accounts cannot be suspended here');
    const row = (await c.query('UPDATE users SET account_status=$1, updated_at=now() WHERE id=$2 RETURNING id, email, role, account_status', [status, t.id])).rows[0];
    if (status === 'SUSPENDED') await c.query('UPDATE refresh_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [t.id]);
    await audit(c, req.user.id, status === 'SUSPENDED' ? 'USER_SUSPENDED' : 'USER_REACTIVATED', 'user', t.id, { reason });
    return row;
  });
  ok(res, camel(u), 'Account status updated');
});

router.get('/jobs/pending', validate(z.object({ page: pg, limit: pg }), 'query'), async (req, res) => {
  const { page, limit, offset } = pageParams(req.valid.query);
  const total = (await query("SELECT count(*) FROM jobs WHERE status='PENDING_REVIEW'")).rows[0].count;
  const rows = (await query(
    `SELECT j.id, j.title, j.description, j.location, j.workplace_type, j.employment_type, j.experience_level, j.salary_min, j.salary_max, j.salary_currency,
       j.deadline, j.updated_at, c.name AS company_name, c.verification_status, cat.name AS category_name
     FROM jobs j JOIN companies c ON c.id=j.company_id LEFT JOIN job_categories cat ON cat.id=j.category_id
     WHERE j.status='PENDING_REVIEW' ORDER BY j.updated_at LIMIT ${limit} OFFSET ${offset}`)).rows;
  ok(res, paged(rows, page, limit, total));
});

router.patch('/jobs/:jobId/review', validate(z.object({
  decision: z.enum(['APPROVE', 'REJECT', 'REQUEST_CHANGES']), reason: z.string().trim().max(1000).optional(),
}).strict().refine((o) => o.decision === 'APPROVE' || (o.reason && o.reason.length >= 3), { path: ['reason'], message: 'A reason is required' })), async (req, res) => {
  const { decision, reason } = req.valid.body;
  const next = { APPROVE: 'PUBLISHED', REJECT: 'REJECTED', REQUEST_CHANGES: 'CHANGES_REQUESTED' }[decision];
  const out = await tx(async (c) => {
    const j = (await c.query('SELECT id, title, status, employer_user_id FROM jobs WHERE id=$1 FOR UPDATE', [req.params.jobId])).rows[0];
    if (!j) throw notFound('Job');
    if (j.status !== 'PENDING_REVIEW') throw unprocessable('INVALID_STATE', `Only jobs pending review can be reviewed (current: ${j.status})`);
    await c.query(
      `UPDATE jobs SET status=$1, review_note=$2, published_at=CASE WHEN $1='PUBLISHED' THEN now() ELSE published_at END, updated_at=now() WHERE id=$3`,
      [next, decision === 'APPROVE' ? null : reason, j.id]);
    await audit(c, req.user.id, `JOB_${decision}`, 'job', j.id, { reason: reason ?? null });
    await notify(c, j.employer_user_id, 'JOB_REVIEW', `Job ${next === 'PUBLISHED' ? 'approved' : next === 'REJECTED' ? 'rejected' : 'needs changes'}`,
      `"${j.title}": ${decision === 'APPROVE' ? 'your listing is now live.' : reason}`, 'job', j.id);
    return { id: j.id, status: next };
  });
  ok(res, out, 'Job reviewed');
});

router.post('/categories', validate(z.object({
  name: z.string().trim().min(2).max(80), description: z.string().trim().max(300).optional().nullable(),
}).strict()), async (req, res) => {
  try {
    const r = await tx(async (c) => {
      const row = (await c.query('INSERT INTO job_categories(name, description) VALUES ($1,$2) RETURNING *', [req.valid.body.name, req.valid.body.description ?? null])).rows[0];
      await audit(c, req.user.id, 'CATEGORY_CREATED', 'category', row.id, { name: row.name });
      return row;
    });
    created(res, camel(r), 'Category created');
  } catch (e) {
    if (e.code === '23505') throw new AppError(409, 'CATEGORY_EXISTS', 'A category with this name already exists');
    throw e;
  }
});

router.get('/categories', async (_req, res) => {
  const { rows } = await query('SELECT *, (SELECT count(*) FROM jobs j WHERE j.category_id=job_categories.id)::int AS job_count FROM job_categories ORDER BY name');
  ok(res, { items: camel(rows) });
});

router.patch('/categories/:categoryId', validate(z.object({
  name: z.string().trim().min(2).max(80).optional(), description: z.string().trim().max(300).nullable().optional(), isActive: z.boolean().optional(),
}).strict()), async (req, res) => {
  const col = { name: 'name', description: 'description', isActive: 'is_active' };
  const sets = [];
  const p = [];
  for (const [k, v] of Object.entries(req.valid.body)) { p.push(v); sets.push(`${col[k]}=$${p.length}`); }
  if (!sets.length) throw new AppError(400, 'VALIDATION_ERROR', 'Nothing to update');
  p.push(req.params.categoryId);
  try {
    const r = await tx(async (c) => {
      const row = (await c.query(`UPDATE job_categories SET ${sets.join(', ')} WHERE id=$${p.length} RETURNING *`, p)).rows[0];
      if (!row) throw notFound('Category');
      await audit(c, req.user.id, 'CATEGORY_UPDATED', 'category', row.id, req.valid.body);
      return row;
    });
    ok(res, camel(r), 'Category updated');
  } catch (e) {
    if (e.code === '23505') throw new AppError(409, 'CATEGORY_EXISTS', 'A category with this name already exists');
    throw e;
  }
});

router.get('/reports', validate(z.object({ status: z.enum(['OPEN', 'REVIEWED', 'ACTIONED', 'DISMISSED']).optional(), page: pg, limit: pg }), 'query'), async (req, res) => {
  const { page, limit, offset } = pageParams(req.valid.query);
  const p = [];
  let w = '1=1';
  if (req.valid.query.status) { p.push(req.valid.query.status); w = 'r.status=$1'; }
  const total = (await query(`SELECT count(*) FROM reports r WHERE ${w}`, p)).rows[0].count;
  const rows = (await query(
    `SELECT r.*, ru.email AS reporter_email,
       CASE r.target_type WHEN 'JOB' THEN (SELECT title FROM jobs WHERE id=r.target_id) ELSE (SELECT email FROM users WHERE id=r.target_id) END AS target_label
     FROM reports r JOIN users ru ON ru.id=r.reporter_user_id WHERE ${w} ORDER BY r.created_at DESC LIMIT ${limit} OFFSET ${offset}`, p)).rows;
  ok(res, paged(rows, page, limit, total));
});

router.patch('/reports/:reportId', validate(z.object({
  status: z.enum(['REVIEWED', 'ACTIONED', 'DISMISSED']), adminNote: z.string().trim().min(3, 'A note is required').max(1000),
}).strict()), async (req, res) => {
  const r = await tx(async (c) => {
    const row = (await c.query(
      'UPDATE reports SET status=$1, admin_note=$2, reviewed_by_user_id=$3, reviewed_at=now() WHERE id=$4 RETURNING *',
      [req.valid.body.status, req.valid.body.adminNote, req.user.id, req.params.reportId])).rows[0];
    if (!row) throw notFound('Report');
    await audit(c, req.user.id, 'REPORT_REVIEWED', 'report', row.id, { status: row.status });
    return row;
  });
  ok(res, camel(r), 'Report updated');
});

router.get('/audit-logs', validate(z.object({
  actorId: z.string().uuid().optional(), action: z.string().trim().max(60).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), page: pg, limit: pg,
}), 'query'), async (req, res) => {
  const f = req.valid.query;
  const { page, limit, offset } = pageParams(f);
  const where = ['1=1'];
  const p = [];
  if (f.actorId) { p.push(f.actorId); where.push(`a.actor_user_id=$${p.length}`); }
  if (f.action) { p.push(f.action); where.push(`a.action=$${p.length}`); }
  if (f.from) { p.push(f.from); where.push(`a.created_at >= $${p.length}::date`); }
  if (f.to) { p.push(f.to); where.push(`a.created_at < ($${p.length}::date + 1)`); }
  const w = where.join(' AND ');
  const total = (await query(`SELECT count(*) FROM audit_logs a WHERE ${w}`, p)).rows[0].count;
  const rows = (await query(
    `SELECT a.*, u.email AS actor_email FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id WHERE ${w} ORDER BY a.created_at DESC LIMIT ${limit} OFFSET ${offset}`, p)).rows;
  ok(res, paged(rows, page, limit, total));
});
