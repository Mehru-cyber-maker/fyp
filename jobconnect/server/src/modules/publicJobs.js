import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { notFound } from '../errors.js';
import { validate } from '../middleware/validate.js';
import { camel, likeEscape, ok, pageParams, paged } from '../utils/http.js';

export const router = Router();

// A job is publicly visible only while PUBLISHED and not past its deadline.
export const OPEN_JOB_SQL = "j.status='PUBLISHED' AND (j.deadline IS NULL OR j.deadline >= current_date)";

export const JOB_CARD_SQL = `
  j.id, j.title, j.location, j.workplace_type, j.employment_type, j.experience_level,
  j.salary_min, j.salary_max, j.salary_currency, j.deadline, j.published_at, j.status,
  json_build_object('id', c.id, 'name', c.name, 'logoUrl', c.logo_url) AS company,
  CASE WHEN cat.id IS NULL THEN NULL ELSE json_build_object('id', cat.id, 'name', cat.name) END AS category,
  COALESCE((SELECT json_agg(json_build_object('name', s.name, 'isRequired', js.is_required) ORDER BY s.name)
            FROM job_skills js JOIN skills s ON s.id = js.skill_id WHERE js.job_id = j.id), '[]') AS skills`;
export const JOB_FROM_SQL = `FROM jobs j JOIN companies c ON c.id = j.company_id LEFT JOIN job_categories cat ON cat.id = j.category_id`;

const SORTS = {
  newest: 'j.published_at DESC NULLS LAST, j.id',
  salary_desc: 'COALESCE(j.salary_max, j.salary_min) DESC NULLS LAST, j.published_at DESC',
  deadline: 'j.deadline ASC NULLS LAST, j.published_at DESC',
};
const num = z.coerce.number().int().min(0).max(100000000);
const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  location: z.string().trim().max(100).optional(),
  categoryId: z.string().uuid().optional(),
  workplaceType: z.enum(['ONSITE', 'HYBRID', 'REMOTE']).optional(),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP', 'TEMPORARY']).optional(),
  experienceLevel: z.enum(['ENTRY', 'MID', 'SENIOR', 'LEAD']).optional(),
  salaryMin: num.optional(),
  salaryMax: num.optional(),
  sort: z.enum(Object.keys(SORTS)).default('newest'),
  page: z.any().optional(), limit: z.any().optional(),
});

router.get('/jobs', validate(listQuery, 'query'), async (req, res) => {
  const f = req.valid.query;
  const { page, limit, offset } = pageParams(f);
  const where = [OPEN_JOB_SQL];
  const p = [];
  const add = (sql, v) => { p.push(v); where.push(sql.replace('?', `$${p.length}`)); };
  if (f.q) {
    const like = `%${likeEscape(f.q)}%`;
    p.push(like);
    const i = p.length;
    where.push(`(j.title ILIKE $${i} OR j.description ILIKE $${i} OR c.name ILIKE $${i}
      OR EXISTS (SELECT 1 FROM job_skills js JOIN skills s ON s.id=js.skill_id WHERE js.job_id=j.id AND s.name ILIKE $${i}))`);
  }
  if (f.location) add('j.location ILIKE ?', `%${likeEscape(f.location)}%`);
  if (f.categoryId) add('j.category_id = ?', f.categoryId);
  if (f.workplaceType) add('j.workplace_type = ?', f.workplaceType);
  if (f.employmentType) add('j.employment_type = ?', f.employmentType);
  if (f.experienceLevel) add('j.experience_level = ?', f.experienceLevel);
  if (f.salaryMin !== undefined) add('COALESCE(j.salary_max, j.salary_min) >= ?', f.salaryMin);
  if (f.salaryMax !== undefined) add('COALESCE(j.salary_min, j.salary_max) <= ?', f.salaryMax);
  const w = where.join(' AND ');
  const total = (await query(`SELECT count(*) ${JOB_FROM_SQL} WHERE ${w}`, p)).rows[0].count;
  const rows = (await query(
    `SELECT ${JOB_CARD_SQL} ${JOB_FROM_SQL} WHERE ${w} ORDER BY ${SORTS[f.sort]} LIMIT ${limit} OFFSET ${offset}`, p)).rows;
  ok(res, paged(rows, page, limit, total), 'Job list loaded');
});

router.get('/jobs/:jobId', async (req, res) => {
  const { rows } = await query(
    `SELECT ${JOB_CARD_SQL}, j.description,
       json_build_object('id', c.id, 'name', c.name, 'logoUrl', c.logo_url, 'website', c.website, 'industry', c.industry,
         'description', c.description, 'location', c.location) AS company
     ${JOB_FROM_SQL} WHERE j.id=$1 AND ${OPEN_JOB_SQL}`, [req.params.jobId]);
  if (!rows[0]) throw notFound('Job');
  ok(res, camel(rows[0]));
});

router.get('/categories', async (_req, res) => {
  const { rows } = await query('SELECT id, name, description FROM job_categories WHERE is_active ORDER BY name');
  ok(res, { items: rows });
});

router.get('/companies', validate(z.object({
  q: z.string().trim().max(100).optional(), industry: z.string().trim().max(100).optional(), page: z.any().optional(), limit: z.any().optional(),
}), 'query'), async (req, res) => {
  const f = req.valid.query;
  const { page, limit, offset } = pageParams(f);
  const where = ['1=1'];
  const p = [];
  if (f.q) { p.push(`%${likeEscape(f.q)}%`); where.push(`c.name ILIKE $${p.length}`); }
  if (f.industry) { p.push(`%${likeEscape(f.industry)}%`); where.push(`c.industry ILIKE $${p.length}`); }
  const w = where.join(' AND ');
  const total = (await query(`SELECT count(*) FROM companies c WHERE ${w}`, p)).rows[0].count;
  const rows = (await query(
    `SELECT c.id, c.name, c.industry, c.location, c.logo_url, c.description, c.verification_status,
       (SELECT count(*) FROM jobs j WHERE j.company_id=c.id AND ${OPEN_JOB_SQL})::int AS open_jobs
     FROM companies c WHERE ${w} ORDER BY c.name LIMIT ${limit} OFFSET ${offset}`, p)).rows;
  ok(res, paged(rows, page, limit, total));
});

router.get('/companies/:companyId', async (req, res) => {
  const { page, limit, offset } = pageParams(req.query);
  const c = (await query(
    'SELECT id, name, website, industry, description, logo_url, location, verification_status FROM companies WHERE id=$1', [req.params.companyId])).rows[0];
  if (!c) throw notFound('Company');
  const total = (await query(`SELECT count(*) FROM jobs j WHERE j.company_id=$1 AND ${OPEN_JOB_SQL}`, [c.id])).rows[0].count;
  const jobs = (await query(
    `SELECT ${JOB_CARD_SQL} ${JOB_FROM_SQL} WHERE j.company_id=$1 AND ${OPEN_JOB_SQL} ORDER BY j.published_at DESC LIMIT ${limit} OFFSET ${offset}`, [c.id])).rows;
  ok(res, { company: camel(c), jobs: paged(jobs, page, limit, total) });
});
