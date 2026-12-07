import { Router } from 'express';
import { query } from '../db.js';
import { notFound } from '../errors.js';
import { authenticate } from '../middleware/auth.js';
import { camel, ok, pageParams, paged } from '../utils/http.js';

export const router = Router();
router.use(authenticate);

router.get('/', async (req, res) => {
  const { page, limit, offset } = pageParams(req.query);
  const unreadOnly = req.query.unreadOnly === 'true';
  const w = `user_id=$1${unreadOnly ? ' AND NOT is_read' : ''}`;
  const total = (await query(`SELECT count(*) FROM notifications WHERE ${w}`, [req.user.id])).rows[0].count;
  const rows = (await query(`SELECT * FROM notifications WHERE ${w} ORDER BY created_at DESC LIMIT ${limit} OFFSET ${offset}`, [req.user.id])).rows;
  const unread = (await query('SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND NOT is_read', [req.user.id])).rows[0].n;
  ok(res, { ...paged(rows, page, limit, total), unread });
});

router.post('/read-all', async (req, res) => {
  const r = await query('UPDATE notifications SET is_read=true WHERE user_id=$1 AND NOT is_read', [req.user.id]);
  ok(res, { updated: r.rowCount });
});

router.patch('/:notificationId/read', async (req, res) => {
  const r = await query('UPDATE notifications SET is_read=true WHERE id=$1 AND user_id=$2 RETURNING *', [req.params.notificationId, req.user.id]);
  if (!r.rows[0]) throw notFound('Notification');
  ok(res, camel(r.rows[0]));
});
