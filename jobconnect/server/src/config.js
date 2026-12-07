import 'dotenv/config';
import path from 'node:path';

const env = process.env;
const isProd = env.NODE_ENV === 'production';
const isTest = env.NODE_ENV === 'test';

function secret(name) {
  const v = env[name];
  if (v && v.length >= 32) return v;
  if (isProd) throw new Error(`${name} must be set to a random string of at least 32 characters`);
  return `dev-only-insecure-${name.toLowerCase()}-change-me-0123456789`;
}

export const config = {
  env: env.NODE_ENV || 'development',
  isProd,
  isTest,
  port: Number(env.PORT || 5000),
  databaseUrl: env.DATABASE_URL || 'postgres://jobconnect:jobconnect@localhost:5432/jobconnect',
  jwtAccessSecret: secret('JWT_ACCESS_SECRET'),
  accessTtl: env.ACCESS_TOKEN_TTL || '15m',
  refreshTtlDays: Number(env.REFRESH_TOKEN_TTL_DAYS || 14),
  corsOrigins: (env.CORS_ORIGINS || 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
  clientUrl: env.CLIENT_URL || 'http://localhost:5173',
  uploadDir: path.resolve(env.UPLOAD_DIR || './storage/resumes'),
  maxResumeBytes: Number(env.MAX_RESUME_BYTES || 5 * 1024 * 1024),
  // true: employer publish goes live immediately. false: goes to PENDING_REVIEW for admin (default per SRS UC-02).
  autoApproveJobs: env.AUTO_APPROVE_JOBS === 'true',
  maxPageSize: 50,
  rateLimitEnabled: !isTest && env.RATE_LIMIT !== 'off',
};
