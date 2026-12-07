import { query } from '../db.js';
import { AppError, forbidden } from '../errors.js';
import { verifyAccess } from '../utils/tokens.js';

export async function authenticate(req, _res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) throw new AppError(401, 'UNAUTHORIZED', 'Please sign in');
  let payload;
  try {
    payload = verifyAccess(token);
  } catch (e) {
    if (e.name === 'TokenExpiredError') throw new AppError(401, 'TOKEN_EXPIRED', 'Session expired');
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid token');
  }
  // Re-read the account on every request so suspension and role changes take effect immediately.
  const { rows } = await query('SELECT id, email, role, account_status FROM users WHERE id=$1', [payload.sub]);
  const u = rows[0];
  if (!u) throw new AppError(401, 'UNAUTHORIZED', 'Invalid token');
  if (u.account_status !== 'ACTIVE') throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended');
  req.user = u;
  next();
}

export const requireRole = (...roles) => (req, _res, next) => {
  if (!roles.includes(req.user.role)) throw forbidden();
  next();
};
