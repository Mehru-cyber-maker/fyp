import fs from 'node:fs';
import { Router } from 'express';
import { z } from 'zod';
import { query, tx } from '../db.js';
import { AppError, conflict, forbidden, notFound } from '../errors.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { storeResume, uploadResume, resumePath } from '../middleware/upload.js';
import { validate } from '../middleware/validate.js';
import { camel, created, ok, pageParams, paged } from '../utils/http.js';
import { JOB_CARD_SQL, JOB_FROM_SQL, OPEN_JOB_SQL } from './publicJobs.js';

export const router = Router(); // mounted at /api/v1 — each route declares its own guards

const seekerOnly = [authenticate, requireRole('SEEKER')];
const text = (max) => z.string().trim().max(max).refine((s) => !/[<>]/.test(s), 'Cannot contain markup');
const optText = (max) => text(max).optional().nullable().transform((v) => (v ? v : null));

const profileSchema = z.object({
  fullName: text(100).pipe(z.string().min(2, 'Full name is required')).optional(),
  headline: optText(150), phone: optText(30), location: optText(100), bio: optText(2000),
  education: z.array(z.object({ school: text(120).pipe(z.string().min(1)), degree: optText(120), field: optText(120), startYear: z.number().int().min(1950).max(2100).optional().nullable(), endYear: z.number().int().min(1950).max(2100).optional().nullable() })).max(10).optional(),
  experience: z.array(z.object({ company: text(120).pipe(z.string().min(1)), title: text(120).pipe(z.string().min(1)), startDate: optText(10), endDate: optText(10), description: optText(1000) })).max(20).optional(),
}).strict();

async function loadProfile(userId) {
  const { rows } = await query(
    `SELECT p.id, p.full_name, u.email, p.headline, p.phone, p.location, p.bio, p.education, p.experience, p.profile_photo_url,
       COALESCE((SELECT json_agg(json_build_object('id', s.id, 'name', s.name, 'level', ss.skill_level) ORDER BY s.name)
                 FROM seeker_skills ss JOIN skills s ON s.id=ss.skill_id WHERE ss.seeker_profile_id=p.id), '[]') AS skills,
       EXISTS (SELECT 1 FROM resumes r WHERE r.user_id=u.id) AS has_resume
     FROM seeker_profiles p JOIN users u ON u.id=p.user_id WHERE p.user_id=$1`, [userId]);
  if (!rows[0]) throw notFound('Profile');
  const r = rows[0];
  const checks = [r.full_name, r.headline, r.phone, r.location, r.bio, r.skills.length, r.has_resume, r.education.length, r.experience.length];
  r.completion = Math.round((checks.filter(Boolean).length / checks.length) * 100);
  delete r.has_resume;
  return camel(r);
}

router.get('/seeker/profile', ...seekerOnly, async (req, res) => ok(res, await loadProfile(req.user.id)));

router.patch('/seeker/profile', ...seekerOnly, validate(profileSchema), async (req, res) => {
  const b = req.valid.body;
  const map = { fullName: 'full_name', headline: 'headline', phone: 'phone', location: 'location', bio: 'bio' };
  const sets = [];
  const p = [];
  for (const [k, col] of Object.entries(map)) if (b[k] !== undefined) { p.push(b[k]); sets.push(`${col}=$${p.length}`); }
  for (const k of ['education', 'experience']) if (b[k] !== undefined) { p.push(JSON.stringify(b[k])); sets.push(`${k}=$${p.length}::jsonb`); }
  if (sets.length) {
    p.push(req.user.id);
    await query(`UPDATE seeker_profiles SET ${sets.join(', ')}, updated_at=now() WHERE user_id=$${p.length}`, p);
  }
  ok(res, await loadProfile(req.user.id), 'Profile updated');
});

router.put('/seeker/skills', ...seekerOnly, validate(z.object({
  skills: z.array(z.union([
    text(60).pipe(z.string().min(1)),
    z.object({ name: text(60).pipe(z.string().min(1)), level: optText(30) }),
  ])).max(50),
})), async (req, res) => {
  const items = req.valid.body.skills.map((s) => (typeof s === 'string' ? { name: s, level: null } : s));
  await tx(async (c) => {
    const pid = (await c.query('SELECT id FROM seeker_profiles WHERE user_id=$1', [req.user.id])).rows[0].id;
    await c.query('DELETE FROM seeker_skills WHERE seeker_profile_id=$1', [pid]);
    for (const s of items) {
      const sk = await c.query(
        `INSERT INTO skills(name) VALUES ($1) ON CONFLICT (lower(name)) DO UPDATE SET name=skills.name RETURNING id`, [s.name]);
      await c.query('INSERT INTO seeker_skills(seeker_profile_id, skill_id, skill_level) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [pid, sk.rows[0].id, s.level]);
    }
  });
  ok(res, { skills: (await loadProfile(req.user.id)).skills }, 'Skills saved');
});

// ---------- resumes ----------
const RESUME_COLS = 'id, file_name, mime_type, file_size, is_default, created_at';

router.get('/seeker/resumes', ...seekerOnly, async (req, res) => {
  const { rows } = await query(`SELECT ${RESUME_COLS} FROM resumes WHERE user_id=$1 ORDER BY is_default DESC, created_at DESC`, [req.user.id]);
  ok(res, { items: camel(rows) });
});

router.post('/seeker/resumes', ...seekerOnly, (req, res, next) => uploadResume(req, res, next), async (req, res) => {
  const name = z.string().trim().max(120).refine((s) => !/[<>/\\]/.test(s)).safeParse(req.body?.displayName);
  const stored = await storeResume(req.file);
  const base = (req.body?.displayName && name.success && name.data) || req.file.originalname.replace(/[^\w.\- ()]/g, '_').slice(0, 120) || 'resume';
  const fileName = base.toLowerCase().endsWith(stored.ext) ? base : base + stored.ext;
  const row = await tx(async (c) => {
    const has = (await c.query('SELECT 1 FROM resumes WHERE user_id=$1 LIMIT 1', [req.user.id])).rowCount;
    if ((await c.query('SELECT count(*) FROM resumes WHERE user_id=$1', [req.user.id])).rows[0].count >= 10)
      throw new AppError(422, 'RESUME_LIMIT', 'You can store up to 10 resumes');
    return (await c.query(
      `INSERT INTO resumes(user_id, file_name, storage_key, mime_type, file_size, is_default) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${RESUME_COLS}`,
      [req.user.id, fileName, stored.key, stored.mime, stored.size, !has])).rows[0];
  }).catch((e) => { fs.promises.unlink(resumePath(stored.key)).catch(() => {}); throw e; });
  created(res, camel(row), 'Resume uploaded');
});

router.patch('/seeker/resumes/:resumeId/default', ...seekerOnly, async (req, res) => {
  const row = await tx(async (c) => {
    const own = await c.query('SELECT id FROM resumes WHERE id=$1 AND user_id=$2 FOR UPDATE', [req.params.resumeId, req.user.id]);
    if (!own.rowCount) throw notFound('Resume');
    await c.query('UPDATE resumes SET is_default=false WHERE user_id=$1 AND is_default', [req.user.id]);
    return (await c.query(`UPDATE resumes SET is_default=true WHERE id=$1 RETURNING ${RESUME_COLS}`, [req.params.resumeId])).rows[0];
  });
  ok(res, camel(row), 'Default resume updated');
});

router.delete('/seeker/resumes/:resumeId', ...seekerOnly, async (req, res) => {
  const r = (await query('SELECT id, storage_key, is_default FROM resumes WHERE id=$1 AND user_id=$2', [req.params.resumeId, req.user.id])).rows[0];
  if (!r) throw notFound('Resume');
  if ((await query('SELECT 1 FROM applications WHERE resume_id=$1 LIMIT 1', [r.id])).rowCount)
    throw conflict('RESUME_IN_USE', 'This resume is attached to an application and cannot be deleted');
  await query('DELETE FROM resumes WHERE id=$1', [r.id]);
  if (r.is_default) await query('UPDATE resumes SET is_default=true WHERE id=(SELECT id FROM resumes WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1)', [req.user.id]);
  await fs.promises.unlink(resumePath(r.storage_key)).catch(() => {});
  res.status(204).end();
});

// Private download: owner, employer who received it in an application to their job, or admin.
router.get('/resumes/:resumeId/download', authenticate, async (req, res) => {
  const r = (await query('SELECT * FROM resumes WHERE id=$1', [req.params.resumeId])).rows[0];
  if (!r) throw notFound('Resume');
  let allowed = r.user_id === req.user.id || req.user.role === 'ADMIN';
  if (!allowed && req.user.role === 'EMPLOYER') {
    allowed = (await query(
      `SELECT 1 FROM applications a JOIN jobs j ON j.id=a.job_id
       WHERE a.resume_id=$1 AND j.employer_user_id=$2 AND a.status <> 'WITHDRAWN' LIMIT 1`, [r.id, req.user.id])).rowCount > 0;
  }
  if (!allowed) throw notFound('Resume'); // do not reveal existence
  const file = resumePath(r.storage_key);
  if (!fs.existsSync(file)) throw notFound('File');
  res.set({ 'Content-Type': r.mime_type, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(r.file_name)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(file).pipe(res);
});

// ---------- saved jobs ----------
router.get('/saved-jobs', ...seekerOnly, async (req, res) => {
  const { page, limit, offset } = pageParams(req.query);
  const total = (await query('SELECT count(*) FROM saved_jobs WHERE user_id=$1', [req.user.id])).rows[0].count;
  const rows = (await query(
    `SELECT ${JOB_CARD_SQL}, sj.created_at AS saved_at, (${OPEN_JOB_SQL}) AS is_open
     FROM saved_jobs sj JOIN jobs j ON j.id=sj.job_id JOIN companies c ON c.id=j.company_id LEFT JOIN job_categories cat ON cat.id=j.category_id
     WHERE sj.user_id=$1 ORDER BY sj.created_at DESC LIMIT ${limit} OFFSET ${offset}`, [req.user.id])).rows;
  ok(res, paged(rows, page, limit, total));
});

router.post('/saved-jobs', ...seekerOnly, validate(z.object({ jobId: z.string().uuid() })), async (req, res) => {
  const { jobId } = req.valid.body;
  const job = (await query(`SELECT 1 FROM jobs j WHERE j.id=$1 AND ${OPEN_JOB_SQL}`, [jobId])).rowCount;
  if (!job) throw notFound('Job');
  const r = await query('INSERT INTO saved_jobs(user_id, job_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING id', [req.user.id, jobId]);
  if (r.rowCount) created(res, { jobId }, 'Job saved'); else ok(res, { jobId }, 'Job already saved');
});

router.delete('/saved-jobs/:jobId', ...seekerOnly, async (req, res) => {
  await query('DELETE FROM saved_jobs WHERE user_id=$1 AND job_id=$2', [req.user.id, req.params.jobId]);
  res.status(204).end();
});

// ---------- my applications + dashboard ----------
router.get('/applications/me', ...seekerOnly, validate(z.object({
  status: z.enum(['SUBMITTED', 'UNDER_REVIEW', 'SHORTLISTED', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED', 'WITHDRAWN']).optional(),
  page: z.any().optional(), limit: z.any().optional(),
}), 'query'), async (req, res) => {
  const { page, limit, offset } = pageParams(req.valid.query);
  const p = [req.user.id];
  let w = 'a.applicant_user_id=$1';
  if (req.valid.query.status) { p.push(req.valid.query.status); w += ` AND a.status=$${p.length}`; }
  const total = (await query(`SELECT count(*) FROM applications a WHERE ${w}`, p)).rows[0].count;
  const rows = (await query(
    `SELECT a.id, a.status, a.applied_at, a.updated_at, a.job_id, j.title AS job_title, j.status AS job_status, c.name AS company_name, c.id AS company_id
     FROM applications a JOIN jobs j ON j.id=a.job_id JOIN companies c ON c.id=j.company_id
     WHERE ${w} ORDER BY a.applied_at DESC LIMIT ${limit} OFFSET ${offset}`, p)).rows;
  ok(res, paged(rows, page, limit, total));
});

router.get('/seeker/dashboard', ...seekerOnly, async (req, res) => {
  const [apps, saved, recent, recs] = await Promise.all([
    query('SELECT status, count(*)::int AS n FROM applications WHERE applicant_user_id=$1 GROUP BY status', [req.user.id]),
    query('SELECT count(*)::int AS n FROM saved_jobs WHERE user_id=$1', [req.user.id]),
    query(`SELECT a.id, a.status, a.updated_at, j.title AS job_title, c.name AS company_name FROM applications a
           JOIN jobs j ON j.id=a.job_id JOIN companies c ON c.id=j.company_id WHERE a.applicant_user_id=$1 ORDER BY a.updated_at DESC LIMIT 5`, [req.user.id]),
    // Recommendations: open jobs sharing at least one skill with the profile, else newest jobs. Simple heuristic, not ML.
    query(`SELECT ${JOB_CARD_SQL} ${JOB_FROM_SQL} WHERE ${OPEN_JOB_SQL}
             AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id=j.id AND a.applicant_user_id=$1)
           ORDER BY (SELECT count(*) FROM job_skills js JOIN seeker_skills ss ON ss.skill_id=js.skill_id
                     JOIN seeker_profiles sp ON sp.id=ss.seeker_profile_id WHERE js.job_id=j.id AND sp.user_id=$1) DESC, j.published_at DESC LIMIT 5`, [req.user.id]),
  ]);
  const byStatus = Object.fromEntries(apps.rows.map((r) => [r.status, r.n]));
  const profile = await loadProfile(req.user.id);
  ok(res, camel({
    applicationCount: apps.rows.reduce((s, r) => s + r.n, 0), applicationsByStatus: byStatus, savedJobs: saved.rows[0].n,
    profileCompletion: profile.completion, recentApplications: recent.rows, recommendedJobs: recs.rows,
  }));
});
