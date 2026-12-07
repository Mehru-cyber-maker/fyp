import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { config } from '../config.js';
import { query, tx } from '../db.js';
import { AppError, conflict } from '../errors.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { audit } from '../utils/audit.js';
import { ok, created, camel } from '../utils/http.js';
import { sendMail } from '../utils/mailer.js';
import { randomToken, sha256, signAccess } from '../utils/tokens.js';

export const router = Router();
const COOKIE = 'jc_refresh';
const cookieOpts = () => ({
  httpOnly: true,
  secure: config.isProd,
  sameSite: config.isProd ? 'none' : 'lax',
  path: '/api/v1/auth',
  maxAge: config.refreshTtlDays * 86400 * 1000,
});
// Pre-computed hash so login takes similar time whether or not the email exists.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

const password = z.string().min(8, 'At least 8 characters').max(72, 'At most 72 characters')
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Use at least one letter and one number');
const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);
const plainText = (min, max, label) => z.string().trim().min(min, `${label} is required`).max(max)
  .refine((s) => !/[<>]/.test(s), `${label} cannot contain markup`);

const safeUser = (u) => ({ id: u.id, email: u.email, role: u.role, accountStatus: u.account_status, createdAt: u.created_at });

async function startSession(db, res, user) {
  const token = randomToken();
  await db.query(
    "INSERT INTO refresh_sessions(user_id, token_hash, expires_at) VALUES ($1,$2, now() + ($3 || ' days')::interval)",
    [user.id, sha256(token), String(config.refreshTtlDays)],
  );
  res.cookie(COOKIE, token, cookieOpts());
  return signAccess(user);
}

router.post('/register',
  validate(z.object({ role: z.enum(['SEEKER', 'EMPLOYER']), fullName: plainText(2, 100, 'Full name'), email, password })),
  async (req, res) => {
    const { role, fullName, email: em, password: pw } = req.valid.body;
    const hash = await bcrypt.hash(pw, 12);
    const user = await tx(async (c) => {
      const dup = await c.query('SELECT 1 FROM users WHERE lower(email)=$1', [em]);
      if (dup.rowCount) throw conflict('EMAIL_ALREADY_EXISTS', 'An account already uses this email');
      const { rows } = await c.query(
        'INSERT INTO users(email, password_hash, role) VALUES ($1,$2,$3) RETURNING *', [em, hash, role]);
      if (role === 'SEEKER') await c.query('INSERT INTO seeker_profiles(user_id, full_name) VALUES ($1,$2)', [rows[0].id, fullName]);
      else await c.query('INSERT INTO employer_profiles(user_id, contact_name) VALUES ($1,$2)', [rows[0].id, fullName]);
      return rows[0];
    }).catch((e) => { // concurrent duplicate registration hits the unique index
      if (e.code === '23505') throw conflict('EMAIL_ALREADY_EXISTS', 'An account already uses this email');
      throw e;
    });
    created(res, safeUser(user), 'Account created');
  });

router.post('/login', validate(z.object({ email, password: z.string().min(1).max(200) })), async (req, res) => {
  const { email: em, password: pw } = req.valid.body;
  const { rows } = await query('SELECT * FROM users WHERE lower(email)=$1', [em]);
  const u = rows[0];
  const match = await bcrypt.compare(pw, u ? u.password_hash : DUMMY_HASH);
  if (!u || !match) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  if (u.account_status !== 'ACTIVE') throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended');
  const accessToken = await startSession({ query }, res, u);
  ok(res, { user: safeUser(u), accessToken }, 'Signed in');
});

router.post('/refresh', async (req, res) => {
  const token = req.cookies?.[COOKIE];
  if (!token) throw new AppError(401, 'UNAUTHORIZED', 'No session');
  const result = await tx(async (c) => {
    const { rows } = await c.query(
      `SELECT s.id AS sid, u.* FROM refresh_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at > now() FOR UPDATE OF s`, [sha256(token)]);
    const u = rows[0];
    if (!u || u.account_status !== 'ACTIVE') return null;
    await c.query('UPDATE refresh_sessions SET revoked_at=now() WHERE id=$1', [u.sid]); // rotate
    return { user: u, accessToken: await startSession(c, res, u) };
  });
  if (!result) {
    res.clearCookie(COOKIE, { ...cookieOpts(), maxAge: undefined });
    throw new AppError(401, 'UNAUTHORIZED', 'Session is no longer valid');
  }
  ok(res, { user: safeUser(result.user), accessToken: result.accessToken }, 'Session refreshed');
});

router.post('/logout', async (req, res) => {
  const token = req.cookies?.[COOKIE];
  if (token) await query('UPDATE refresh_sessions SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL', [sha256(token)]);
  res.clearCookie(COOKIE, { ...cookieOpts(), maxAge: undefined });
  res.status(204).end();
});

router.post('/forgot-password', validate(z.object({ email })), async (req, res) => {
  const { rows } = await query("SELECT id, email FROM users WHERE lower(email)=$1 AND account_status='ACTIVE'", [req.valid.body.email]);
  if (rows[0]) {
    const token = randomToken();
    await query("INSERT INTO password_resets(user_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '1 hour')", [rows[0].id, sha256(token)]);
    await sendMail({
      to: rows[0].email,
      subject: 'Reset your JobConnect password',
      text: `Use this link within 1 hour: ${config.clientUrl}/reset-password?token=${token}`,
    });
  }
  ok(res, null, 'If that email is registered, a reset link has been sent');
});

router.post('/reset-password', validate(z.object({ token: z.string().min(20).max(200), newPassword: password })), async (req, res) => {
  const { token, newPassword } = req.valid.body;
  const hash = await bcrypt.hash(newPassword, 12);
  await tx(async (c) => {
    const { rows } = await c.query(
      'SELECT id, user_id FROM password_resets WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now() FOR UPDATE', [sha256(token)]);
    if (!rows[0]) throw new AppError(400, 'VALIDATION_ERROR', 'Reset link is invalid or expired', { token: 'Invalid or expired' });
    await c.query('UPDATE password_resets SET used_at=now() WHERE id=$1', [rows[0].id]);
    await c.query('UPDATE users SET password_hash=$1, updated_at=now() WHERE id=$2', [hash, rows[0].user_id]);
    await c.query('UPDATE refresh_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [rows[0].user_id]);
    await audit(c, rows[0].user_id, 'PASSWORD_RESET', 'user', rows[0].user_id);
  });
  ok(res, null, 'Password updated');
});

router.get('/me', authenticate, async (req, res) => {
  const u = req.user;
  let profile = null;
  if (u.role === 'SEEKER') profile = (await query('SELECT full_name FROM seeker_profiles WHERE user_id=$1', [u.id])).rows[0];
  if (u.role === 'EMPLOYER') profile = (await query('SELECT contact_name AS full_name, company_id FROM employer_profiles WHERE user_id=$1', [u.id])).rows[0];
  ok(res, { ...safeUser({ ...u, created_at: undefined }), fullName: profile?.full_name ?? null, ...(u.role === 'EMPLOYER' ? { hasCompany: !!profile?.company_id } : {}) });
});
