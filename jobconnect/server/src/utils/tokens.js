import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export const randomToken = () => crypto.randomBytes(48).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export const signAccess = (user) =>
  jwt.sign({ sub: user.id, role: user.role }, config.jwtAccessSecret, { expiresIn: config.accessTtl, algorithm: 'HS256' });

export const verifyAccess = (token) => jwt.verify(token, config.jwtAccessSecret, { algorithms: ['HS256'] });
