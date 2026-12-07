import { Router } from 'express';
import { z } from 'zod';
import { query, tx } from '../db.js';
import { conflict, notFound, unprocessable } from '../errors.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { notify } from '../utils/audit.js';
import { camel, created, ok } from '../utils/http.js';
import { OPEN_JOB_SQL } from './publicJobs.js';

export const router = Router();
router.use(['/applications', '/jobs/:jobId/applications'], authenticate);

router.post('/jobs/:jobId/applications', requireRole('SEEKER'), validate(z.object({
  resumeId: z.string().uuid('Choose a resume'),
  coverLetter: z.string().trim().max(5000).refine((s) => !/[<>]/.test(s), 'Cannot contain markup').optional().nullable().transform((v) => v || null),
}).strict()), async (req, res) => {
  const { resumeId, coverLetter } = req.valid.body;
  const app = await tx(async (c) => {
    const job = (await c.query(
      `SELECT j.id, j.title, j.employer_user_id, (${OPEN_JOB_SQL}) AS is_open FROM jobs j WHERE j.id=$1 FOR SHARE`, [req.params.jobId])).rows[0];
    if (!job) throw notFound('Job');
    if (!job.is_open) throw unprocessable('JOB_NOT_OPEN', 'This job is no longer accepting applications');
    const resume = await c.query('SELECT 1 FROM resumes WHERE id=$1 AND user_id=$2', [resumeId, req.user.id]);
    if (!resume.rowCount) throw notFound('Resume');
    let row;
    try {
      row = (await c.query(
        'INSERT INTO applications(job_id, applicant_user_id, resume_id, cover_letter) VALUES ($1,$2,$3,$4) RETURNING id, job_id, status, applied_at',
        [job.id, req.user.id, resumeId, coverLetter])).rows[0];
    } catch (e) {
      if (e.code === '23505') throw conflict('DUPLICATE_APPLICATION', 'You have already applied to this job');
      throw e;
    }
    await c.query('INSERT INTO application_status_history(application_id, changed_by_user_id, old_status, new_status) VALUES ($1,$2,NULL,$3)', [row.id, req.user.id, 'SUBMITTED']);
    const name = (await c.query('SELECT full_name FROM seeker_profiles WHERE user_id=$1', [req.user.id])).rows[0]?.full_name ?? 'A candidate';
    await notify(c, job.employer_user_id, 'NEW_APPLICATION', 'New application', `${name} applied for "${job.title}".`, 'application', row.id);
    return row;
  });
  created(res, camel(app), 'Application submitted');
});

router.get('/applications/:applicationId', async (req, res) => {
  const a = (await query(
    `SELECT a.id, a.status, a.cover_letter, a.applied_at, a.updated_at, a.applicant_user_id, a.resume_id,
       j.id AS job_id, j.title AS job_title, j.employer_user_id, c.name AS company_name, r.file_name AS resume_name
     FROM applications a JOIN jobs j ON j.id=a.job_id JOIN companies c ON c.id=j.company_id JOIN resumes r ON r.id=a.resume_id
     WHERE a.id=$1`, [req.params.applicationId])).rows[0];
  const isSeeker = a && a.applicant_user_id === req.user.id;
  const isEmployer = a && (a.employer_user_id === req.user.id || req.user.role === 'ADMIN');
  if (!a || !(isSeeker || isEmployer)) throw notFound('Application');
  const history = (await query(
    'SELECT old_status, new_status, note, created_at FROM application_status_history WHERE application_id=$1 ORDER BY created_at, id', [a.id])).rows;
  const out = { ...a, history };
  if (isEmployer && !isSeeker) {
    out.applicant = (await query(
      `SELECT sp.full_name, u.email, sp.phone, sp.location, sp.headline, sp.bio, sp.education, sp.experience,
         COALESCE((SELECT json_agg(s.name ORDER BY s.name) FROM seeker_skills ss JOIN skills s ON s.id=ss.skill_id WHERE ss.seeker_profile_id=sp.id), '[]') AS skills
       FROM seeker_profiles sp JOIN users u ON u.id=sp.user_id WHERE sp.user_id=$1`, [a.applicant_user_id])).rows[0];
  }
  delete out.employer_user_id; delete out.applicant_user_id;
  ok(res, camel(out));
});

router.post('/applications/:applicationId/withdraw', requireRole('SEEKER'), validate(z.object({ reason: z.string().trim().max(500).optional() }).optional().default({})), async (req, res) => {
  await tx(async (c) => {
    const a = (await c.query(
      'SELECT a.*, j.title, j.employer_user_id FROM applications a JOIN jobs j ON j.id=a.job_id WHERE a.id=$1 AND a.applicant_user_id=$2 FOR UPDATE OF a',
      [req.params.applicationId, req.user.id])).rows[0];
    if (!a) throw notFound('Application');
    if (['HIRED', 'REJECTED', 'WITHDRAWN'].includes(a.status)) throw unprocessable('INVALID_STATUS_TRANSITION', `An application that is ${a.status.toLowerCase()} cannot be withdrawn`);
    await c.query("UPDATE applications SET status='WITHDRAWN', updated_at=now() WHERE id=$1", [a.id]);
    await c.query('INSERT INTO application_status_history(application_id, changed_by_user_id, old_status, new_status, note) VALUES ($1,$2,$3,$4,$5)', [a.id, req.user.id, a.status, 'WITHDRAWN', req.valid.body.reason ?? null]);
    await notify(c, a.employer_user_id, 'APPLICATION_WITHDRAWN', 'Application withdrawn', `A candidate withdrew their application for "${a.title}".`, 'application', a.id);
  });
  ok(res, { id: req.params.applicationId, status: 'WITHDRAWN' }, 'Application withdrawn');
});
