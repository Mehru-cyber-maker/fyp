export const label = (s) => (s ? s.replace(/_/g, ' ').toLowerCase().replace(/^\w|\s\w/g, (c) => c.toUpperCase()) : '');
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
export function fmtSalary(j) {
  const { salaryMin: a, salaryMax: b, salaryCurrency: c } = j;
  if (a == null && b == null) return null;
  const f = (n) => new Intl.NumberFormat(undefined, { style: 'currency', currency: c || 'USD', maximumFractionDigits: 0 }).format(n);
  return a != null && b != null ? `${f(a)} – ${f(b)}` : a != null ? `From ${f(a)}` : `Up to ${f(b)}`;
}
export const ROLE_HOME = { SEEKER: '/seeker', EMPLOYER: '/employer', ADMIN: '/admin' };
export const APP_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'SHORTLISTED', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED', 'WITHDRAWN'];
export const NEXT_STATUS = { SUBMITTED: ['UNDER_REVIEW', 'REJECTED'], UNDER_REVIEW: ['SHORTLISTED', 'REJECTED'], SHORTLISTED: ['INTERVIEW', 'REJECTED'], INTERVIEW: ['OFFER', 'REJECTED'], OFFER: ['HIRED', 'REJECTED'] };
