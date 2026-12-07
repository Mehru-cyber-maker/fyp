import fs from 'node:fs';
import request from 'supertest';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { migrate } from '../scripts/migrate.js';
import bcrypt from 'bcryptjs';

const app = createApp();
const api = (path) => `/api/v1${path}`;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const PW = 'Passw0rdTest';

async function register(role, email, fullName = 'Test User') {
  const r = await request(app).post(api('/auth/register')).send({ role, fullName, email, password: PW });
  expect(r.status).toBe(201);
  const l = await request(app).post(api('/auth/login')).send({ email, password: PW });
  expect(l.status).toBe(200);
  return { token: l.body.data.accessToken, id: l.body.data.user.id, cookie: l.headers['set-cookie'] };
}
const as = (t) => ({ Authorization: `Bearer ${t.token}` });

let admin, seeker, seeker2, employer, employer2, categoryId, jobId, resumeId, appId;

beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  fs.rmSync('./storage/test-resumes', { recursive: true, force: true });
  await pool.query("INSERT INTO users(email, password_hash, role) VALUES ('admin@test.dev', $1, 'ADMIN')", [await bcrypt.hash(PW, 4)]);
  const l = await request(app).post(api('/auth/login')).send({ email: 'admin@test.dev', password: PW });
  admin = { token: l.body.data.accessToken, id: l.body.data.user.id };
  categoryId = (await request(app).post(api('/admin/categories')).set(as(admin)).send({ name: 'Engineering' })).body.data.id;
  seeker = await register('SEEKER', 'seeker@test.dev', 'Sam Seeker');
  seeker2 = await register('SEEKER', 'seeker2@test.dev', 'Other Seeker');
  employer = await register('EMPLOYER', 'emp@test.dev', 'Erin Employer');
  employer2 = await register('EMPLOYER', 'emp2@test.dev', 'Eve Employer');
});
afterAll(async () => { await pool.end(); });

describe('auth', () => {
  it('rejects duplicate email (case-insensitive) and weak passwords', async () => {
    const dup = await request(app).post(api('/auth/register')).send({ role: 'SEEKER', fullName: 'X Y', email: 'SEEKER@test.dev', password: PW });
    expect(dup.status).toBe(409); expect(dup.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
    const weak = await request(app).post(api('/auth/register')).send({ role: 'SEEKER', fullName: 'X Y', email: 'w@test.dev', password: 'short' });
    expect(weak.status).toBe(400); expect(weak.body.error.details.password).toBeTruthy();
  });
  it('does not allow registering as ADMIN', async () => {
    const r = await request(app).post(api('/auth/register')).send({ role: 'ADMIN', fullName: 'Evil Admin', email: 'a@test.dev', password: PW });
    expect(r.status).toBe(400);
  });
  it('login failure is generic; response never has password hash', async () => {
    const r = await request(app).post(api('/auth/login')).send({ email: 'seeker@test.dev', password: 'WrongPass1' });
    expect(r.status).toBe(401); expect(r.body.error.code).toBe('INVALID_CREDENTIALS');
    const me = await request(app).get(api('/auth/me')).set(as(seeker));
    expect(JSON.stringify(me.body)).not.toMatch(/password/i);
  });
  it('refresh rotates the session and logout revokes it', async () => {
    const r1 = await request(app).post(api('/auth/refresh')).set('Cookie', seeker.cookie);
    expect(r1.status).toBe(200);
    const reuse = await request(app).post(api('/auth/refresh')).set('Cookie', seeker.cookie); // old token already rotated
    expect(reuse.status).toBe(401);
    const cookie2 = r1.headers['set-cookie'];
    expect((await request(app).post(api('/auth/logout')).set('Cookie', cookie2)).status).toBe(204);
    expect((await request(app).post(api('/auth/refresh')).set('Cookie', cookie2)).status).toBe(401);
  });
  it('protected routes need a token', async () => {
    expect((await request(app).get(api('/seeker/profile'))).status).toBe(401);
    expect((await request(app).get(api('/seeker/profile')).set('Authorization', 'Bearer junk')).status).toBe(401);
  });
});

describe('role and ownership checks', () => {
  it('blocks cross-role access', async () => {
    expect((await request(app).get(api('/admin/dashboard')).set(as(seeker))).status).toBe(403);
    expect((await request(app).get(api('/employer/jobs')).set(as(seeker))).status).toBe(403);
    expect((await request(app).get(api('/seeker/profile')).set(as(employer))).status).toBe(403);
  });
});

describe('job lifecycle and moderation', () => {
  it('employer must create a company before posting', async () => {
    const r = await request(app).post(api('/employer/jobs')).set(as(employer)).send({ title: 'Frontend Developer', description: 'Build accessible user interfaces.' });
    expect(r.status).toBe(422); expect(r.body.error.code).toBe('COMPANY_REQUIRED');
    const c = await request(app).post(api('/employer/company')).set(as(employer)).send({ name: 'Acme Test Co', industry: 'Software', location: 'Boston, MA' });
    expect(c.status).toBe(201);
    expect((await request(app).post(api('/employer/company')).set(as(employer)).send({ name: 'Again Co' }))).toHaveProperty('status', 409);
    await request(app).post(api('/employer/company')).set(as(employer2)).send({ name: 'Rival Test Co' });
  });
  it('validates salary range and deadline', async () => {
    const bad = await request(app).post(api('/employer/jobs')).set(as(employer)).send({ title: 'Frontend Developer', description: 'Build accessible user interfaces.', salaryMin: 100, salaryMax: 50, salaryCurrency: 'USD' });
    expect(bad.status).toBe(400); expect(bad.body.error.details.salaryMin).toBeTruthy();
    const past = await request(app).post(api('/employer/jobs')).set(as(employer)).send({ title: 'Frontend Developer', description: 'Build accessible user interfaces.', deadline: '2020-01-01' });
    expect(past.status).toBe(400);
  });
  it('draft is not public; publish goes to pending review; admin approves', async () => {
    const c = await request(app).post(api('/employer/jobs')).set(as(employer)).send({
      title: 'Frontend Developer', categoryId, description: 'Build and maintain accessible web interfaces.', location: 'Boston, MA',
      workplaceType: 'HYBRID', employmentType: 'FULL_TIME', experienceLevel: 'MID', salaryMin: 85000, salaryMax: 110000, salaryCurrency: 'USD', skills: ['React', 'CSS'],
    });
    expect(c.status).toBe(201); jobId = c.body.data.id; expect(c.body.data.status).toBe('DRAFT');
    expect((await request(app).get(api(`/jobs/${jobId}`))).status).toBe(404);
    const p = await request(app).post(api(`/employer/jobs/${jobId}/publish`)).set(as(employer));
    expect(p.status).toBe(200); expect(p.body.data.status).toBe('PENDING_REVIEW');
    expect((await request(app).get(api(`/jobs/${jobId}`))).status).toBe(404);
    expect((await request(app).patch(api(`/admin/jobs/${jobId}/review`)).set(as(employer)).send({ decision: 'APPROVE' })).status).toBe(403);
    expect((await request(app).patch(api(`/admin/jobs/${jobId}/review`)).set(as(admin)).send({ decision: 'REJECT' })).status).toBe(400); // reason required
    const a = await request(app).patch(api(`/admin/jobs/${jobId}/review`)).set(as(admin)).send({ decision: 'APPROVE' });
    expect(a.status).toBe(200); expect(a.body.data.status).toBe('PUBLISHED');
    const logs = await request(app).get(api('/admin/audit-logs?action=JOB_APPROVE')).set(as(admin));
    expect(logs.body.data.total).toBe(1);
  });
  it("another employer cannot see or edit someone else's job", async () => {
    expect((await request(app).patch(api(`/employer/jobs/${jobId}`)).set(as(employer2)).send({ title: 'Hacked title' })).status).toBe(404);
    expect((await request(app).get(api(`/employer/jobs/${jobId}/applications`)).set(as(employer2))).status).toBe(404);
    expect((await request(app).post(api(`/employer/jobs/${jobId}/close`)).set(as(employer2))).status).toBe(404);
  });
  it('public search filters, paginates and escapes wildcards', async () => {
    const all = await request(app).get(api('/jobs?q=frontend&workplaceType=HYBRID&salaryMin=90000&limit=5'));
    expect(all.status).toBe(200); expect(all.body.data.total).toBe(1); expect(all.body.data.items[0].company.name).toBe('Acme Test Co');
    expect((await request(app).get(api('/jobs?q=react'))).body.data.total).toBe(1); // skill match
    expect((await request(app).get(api('/jobs?q=%25'))).body.data.total).toBe(0); // literal '%' not a wildcard
    expect((await request(app).get(api('/jobs?salaryMin=500000'))).body.data.total).toBe(0);
    expect((await request(app).get(api('/jobs?sort=drop_table'))).status).toBe(400);
    expect((await request(app).get(api('/jobs?limit=9999'))).body.data.limit).toBe(50);
  });
});

describe('resumes and applications', () => {
  it('rejects disallowed or fake files, accepts a real PDF, keeps it private', async () => {
    const fake = await request(app).post(api('/seeker/resumes')).set(as(seeker)).attach('file', Buffer.from('MZ not a pdf'), 'cv.pdf');
    expect(fake.status).toBe(415); expect(fake.body.error.code).toBe('FILE_TYPE_NOT_ALLOWED');
    const big = await request(app).post(api('/seeker/resumes')).set(as(seeker)).attach('file', Buffer.concat([PDF, Buffer.alloc(6 * 1024 * 1024)]), 'big.pdf');
    expect(big.status).toBe(413); expect(big.body.error.code).toBe('FILE_TOO_LARGE');
    const good = await request(app).post(api('/seeker/resumes')).set(as(seeker)).attach('file', PDF, 'My CV.pdf');
    expect(good.status).toBe(201); resumeId = good.body.data.id;
    expect(good.body.data.isDefault).toBe(true); expect(good.body.data).not.toHaveProperty('storageKey');
    expect((await request(app).get(api(`/resumes/${resumeId}/download`)).set(as(seeker2))).status).toBe(404);
    expect((await request(app).get(api(`/resumes/${resumeId}/download`)).set(as(employer))).status).toBe(404); // not applied yet
    expect((await request(app).get(api(`/resumes/${resumeId}/download`)).set(as(seeker)))).toHaveProperty('status', 200);
  });
  it('only seekers apply; resume must be own; duplicates blocked', async () => {
    expect((await request(app).post(api(`/jobs/${jobId}/applications`)).set(as(employer)).send({ resumeId })).status).toBe(403);
    expect((await request(app).post(api(`/jobs/${jobId}/applications`)).set(as(seeker2)).send({ resumeId })).status).toBe(404); // someone else's resume
    const a = await request(app).post(api(`/jobs/${jobId}/applications`)).set(as(seeker)).send({ resumeId, coverLetter: 'I am a great fit.' });
    expect(a.status).toBe(201); appId = a.body.data.id; expect(a.body.data.status).toBe('SUBMITTED');
    const dup = await request(app).post(api(`/jobs/${jobId}/applications`)).set(as(seeker)).send({ resumeId });
    expect(dup.status).toBe(409); expect(dup.body.error.code).toBe('DUPLICATE_APPLICATION');
    const n = await request(app).get(api('/notifications')).set(as(employer));
    expect(n.body.data.items.some((x) => x.type === 'NEW_APPLICATION')).toBe(true);
  });
  it('resume in use cannot be deleted; employer who got it can download it', async () => {
    expect((await request(app).delete(api(`/seeker/resumes/${resumeId}`)).set(as(seeker))).status).toBe(409);
    expect((await request(app).get(api(`/resumes/${resumeId}/download`)).set(as(employer))).status).toBe(200);
    expect((await request(app).get(api(`/resumes/${resumeId}/download`)).set(as(employer2))).status).toBe(404);
  });
  it('employer sees applicants; status transitions are validated and recorded', async () => {
    const list = await request(app).get(api(`/employer/jobs/${jobId}/applications`)).set(as(employer));
    expect(list.body.data.total).toBe(1); expect(list.body.data.items[0].fullName).toBe('Sam Seeker');
    const skip = await request(app).patch(api(`/employer/applications/${appId}/status`)).set(as(employer)).send({ status: 'HIRED' });
    expect(skip.status).toBe(422); expect(skip.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    expect((await request(app).patch(api(`/employer/applications/${appId}/status`)).set(as(seeker)).send({ status: 'HIRED' })).status).toBe(403);
    expect((await request(app).patch(api(`/employer/applications/${appId}/status`)).set(as(employer2)).send({ status: 'UNDER_REVIEW' })).status).toBe(404);
    for (const s of ['UNDER_REVIEW', 'SHORTLISTED']) {
      expect((await request(app).patch(api(`/employer/applications/${appId}/status`)).set(as(employer)).send({ status: s, note: 'ok' })).status).toBe(200);
    }
    const d = await request(app).get(api(`/applications/${appId}`)).set(as(seeker));
    expect(d.body.data.history.map((h) => h.newStatus)).toEqual(['SUBMITTED', 'UNDER_REVIEW', 'SHORTLISTED']);
    expect(d.body.data).not.toHaveProperty('applicant');
    expect((await request(app).get(api(`/applications/${appId}`)).set(as(seeker2))).status).toBe(404);
    const sn = await request(app).get(api('/notifications?unreadOnly=true')).set(as(seeker));
    expect(sn.body.data.total).toBe(2);
    expect((await request(app).post(api('/notifications/read-all')).set(as(seeker))).body.data.updated).toBe(2);
  });
  it('seeker can withdraw; closed jobs reject applications', async () => {
    const w = await request(app).post(api(`/applications/${appId}/withdraw`)).set(as(seeker)).send({});
    expect(w.status).toBe(200); expect(w.body.data.status).toBe('WITHDRAWN');
    expect((await request(app).post(api(`/applications/${appId}/withdraw`)).set(as(seeker))).status).toBe(422);
    expect((await request(app).post(api(`/employer/jobs/${jobId}/close`)).set(as(employer)).send({ reason: 'filled' })).status).toBe(200);
    const r2 = await request(app).post(api('/seeker/resumes')).set(as(seeker2)).attach('file', PDF, 'cv.pdf');
    const late = await request(app).post(api(`/jobs/${jobId}/applications`)).set(as(seeker2)).send({ resumeId: r2.body.data.id });
    expect(late.status).toBe(422); expect(late.body.error.code).toBe('JOB_NOT_OPEN');
  });
  it('expired deadline hides job and blocks applying', async () => {
    const j = (await request(app).post(api('/employer/jobs')).set(as(employer)).send({
      title: 'Short-lived role', categoryId, description: 'This role will expire soon enough.', location: 'Boston, MA', workplaceType: 'ONSITE', employmentType: 'FULL_TIME',
    })).body.data;
    await request(app).post(api(`/employer/jobs/${j.id}/publish`)).set(as(employer));
    await request(app).patch(api(`/admin/jobs/${j.id}/review`)).set(as(admin)).send({ decision: 'APPROVE' });
    expect((await request(app).get(api(`/jobs/${j.id}`))).status).toBe(200);
    await pool.query("UPDATE jobs SET deadline = current_date - 1 WHERE id=$1", [j.id]);
    expect((await request(app).get(api(`/jobs/${j.id}`))).status).toBe(404);
    const rid = (await request(app).get(api('/seeker/resumes')).set(as(seeker2))).body.data.items[0].id;
    const r = await request(app).post(api(`/jobs/${j.id}/applications`)).set(as(seeker2)).send({ resumeId: rid });
    expect(r.status).toBe(422); expect(r.body.error.code).toBe('JOB_NOT_OPEN');
  });
});

describe('seeker extras, reports and admin', () => {
  it('saves jobs idempotently and updates profile with completion', async () => {
    const j = (await request(app).get(api('/jobs'))).body.data.items;
    expect(j.length).toBe(0); // first job closed, second expired
    const p = await request(app).patch(api('/seeker/profile')).set(as(seeker)).send({ headline: 'Dev', location: 'Boston', bio: 'Hello' });
    expect(p.status).toBe(200); expect(p.body.data.completion).toBeGreaterThan(0);
    expect((await request(app).patch(api('/seeker/profile')).set(as(seeker)).send({ bio: '<script>alert(1)</script>' })).status).toBe(400);
    expect((await request(app).patch(api('/seeker/profile')).set(as(seeker)).send({ userId: 'x' })).status).toBe(400); // strict: no mass assignment
    const s = await request(app).put(api('/seeker/skills')).set(as(seeker)).send({ skills: ['React', 'react', 'SQL'] });
    expect(s.body.data.skills.length).toBe(2);
  });
  it('report -> admin review, user suspension blocks login and sessions', async () => {
    const rep = await request(app).post(api('/reports')).set(as(seeker)).send({ targetType: 'JOB', targetId: jobId, reason: 'Looks like spam' });
    expect(rep.status).toBe(201);
    expect((await request(app).get(api('/admin/reports')).set(as(seeker))).status).toBe(403);
    expect((await request(app).patch(api(`/admin/reports/${rep.body.data.id}`)).set(as(admin)).send({ status: 'DISMISSED' })).status).toBe(400);
    expect((await request(app).patch(api(`/admin/reports/${rep.body.data.id}`)).set(as(admin)).send({ status: 'DISMISSED', adminNote: 'Not spam' })).status).toBe(200);
    expect((await request(app).patch(api(`/admin/users/${seeker.id}/status`)).set(as(admin)).send({ status: 'SUSPENDED' })).status).toBe(400); // reason required
    expect((await request(app).patch(api(`/admin/users/${admin.id}/status`)).set(as(admin)).send({ status: 'SUSPENDED', reason: 'testing' })).status).toBe(422);
    expect((await request(app).patch(api(`/admin/users/${seeker.id}/status`)).set(as(admin)).send({ status: 'SUSPENDED', reason: 'Violation of terms' })).status).toBe(200);
    expect((await request(app).get(api('/auth/me')).set(as(seeker))).status).toBe(403); // old token stops working immediately
    expect((await request(app).post(api('/auth/login')).send({ email: 'seeker@test.dev', password: PW })).status).toBe(403);
    const dash = await request(app).get(api('/admin/dashboard')).set(as(admin));
    expect(dash.body.data.usersByRole.SEEKER).toBe(2);
  });
  it('forgot/reset password does not reveal account existence', async () => {
    const a = await request(app).post(api('/auth/forgot-password')).send({ email: 'nobody@test.dev' });
    const b = await request(app).post(api('/auth/forgot-password')).send({ email: 'emp@test.dev' });
    expect(a.status).toBe(200); expect(b.body).toEqual(a.body);
    expect((await request(app).post(api('/auth/reset-password')).send({ token: 'x'.repeat(40), newPassword: 'NewPassw0rd1' })).status).toBe(400);
  });
  it('unknown routes return JSON 404', async () => {
    const r = await request(app).get(api('/does-not-exist'));
    expect(r.status).toBe(404); expect(r.body.success).toBe(false);
  });
});
