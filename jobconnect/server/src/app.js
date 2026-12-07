import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { config } from './config.js';
import { pool } from './db.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { router as admin } from './modules/admin.js';
import { router as applications } from './modules/applications.js';
import { router as auth } from './modules/auth.js';
import { router as employer } from './modules/employer.js';
import { router as notifications } from './modules/notifications.js';
import { router as publicJobs } from './modules/publicJobs.js';
import { router as reports } from './modules/reports.js';
import { router as seeker } from './modules/seeker.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.isProd) app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins, credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  app.get('/readyz', async (_req, res) => {
    try { await pool.query('SELECT 1'); res.json({ ok: true }); } catch { res.status(503).json({ ok: false }); }
  });

  const v1 = express.Router();
  if (config.rateLimitEnabled) {
    const body = { success: false, message: 'Too many requests. Please try again later.', error: { code: 'RATE_LIMITED' } };
    v1.use('/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: body }));
    v1.use(rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false, message: body }));
  }
  v1.use('/auth', auth);
  v1.use('/employer', employer);
  v1.use('/notifications', notifications);
  v1.use('/reports', reports);
  v1.use('/admin', admin);
  v1.use(publicJobs);
  v1.use(seeker);
  v1.use(applications);
  app.use('/api/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
