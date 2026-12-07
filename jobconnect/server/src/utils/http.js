import { config } from '../config.js';

export const ok = (res, data, message = 'OK', status = 200) =>
  res.status(status).json({ success: true, message, data });
export const created = (res, data, message = 'Created') => ok(res, data, message, 201);

const camelKey = (k) => k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
export function camel(v) {
  if (Array.isArray(v)) return v.map(camel);
  if (v && typeof v === 'object' && !(v instanceof Date) && Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [camelKey(k), camel(x)]));
  }
  return v;
}

export function pageParams(q) {
  const page = Math.max(1, Number.parseInt(q.page, 10) || 1);
  const limit = Math.min(config.maxPageSize, Math.max(1, Number.parseInt(q.limit, 10) || 20));
  return { page, limit, offset: (page - 1) * limit };
}

export const paged = (items, page, limit, total) => ({ items: camel(items), page, limit, total: Number(total) });

// Escape LIKE wildcards in user-supplied search text.
export const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
