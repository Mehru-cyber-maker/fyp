import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { notFound } from '../errors.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { camel, created } from '../utils/http.js';

export const router = Router();

// Any signed-in user can report a job or an account (reports module in the architecture doc).
router.post('/', authenticate, validate(z.object({
  targetType: z.enum(['JOB', 'USER']), targetId: z.string().uuid(),
  reason: z.string().trim().min(3, 'Give a reason').max(200), details: z.string().trim().max(2000).optional().nullable(),
}).strict()), async (req, res) => {
  const b = req.valid.body;
  const exists = await query(b.targetType === 'JOB' ? 'SELECT 1 FROM jobs WHERE id=$1' : 'SELECT 1 FROM users WHERE id=$1', [b.targetId]);
  if (!exists.rowCount) throw notFound('Report target');
  const r = await query(
    'INSERT INTO reports(reporter_user_id, target_type, target_id, reason, details) VALUES ($1,$2,$3,$4,$5) RETURNING id, status, created_at',
    [req.user.id, b.targetType, b.targetId, b.reason, b.details ?? null]);
  created(res, camel(r.rows[0]), 'Report submitted');
});
