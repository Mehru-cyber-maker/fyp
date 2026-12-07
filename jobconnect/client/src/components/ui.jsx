import { createContext, useCallback, useContext, useId, useState } from 'react';
import { label } from '../lib/format.js';

export function Spinner({ text = 'Loading…' }) {
  return <div role="status" className="flex items-center justify-center gap-3 py-12 text-slate-500"><span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-action" />{text}</div>;
}
export const Empty = ({ title, children }) => (
  <div className="card p-10 text-center"><p className="font-semibold text-slate-700">{title}</p>{children && <div className="mt-2 text-sm text-slate-500">{children}</div>}</div>
);
export const ErrorBox = ({ error, onRetry }) => error ? (
  <div role="alert" className="rounded-lg border border-danger/40 bg-red-50 p-4 text-sm text-red-800">
    {error.message}{onRetry && <button type="button" onClick={onRetry} className="ml-3 font-semibold underline">Retry</button>}
  </div>
) : null;

export function Field({ label: text, error, hint, children, as: As = 'input', className = '', ...props }) {
  const id = useId();
  const el = As === 'select'
    ? <select id={id} className="input" aria-invalid={!!error} {...props}>{children}</select>
    : <As id={id} className="input" aria-invalid={!!error} aria-describedby={error ? `${id}-e` : undefined} {...props} />;
  return (
    <div className={className}>
      <label htmlFor={id} className="label">{text}</label>
      {el}
      {hint && !error && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      {error && <p id={`${id}-e`} className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}

const TONES = {
  green: 'bg-green-100 text-green-800', amber: 'bg-amber-100 text-amber-800', red: 'bg-red-100 text-red-800',
  blue: 'bg-blue-100 text-blue-800', slate: 'bg-slate-100 text-slate-700',
};
const STATUS_TONE = {
  PUBLISHED: 'green', HIRED: 'green', OFFER: 'green', ACTIVE: 'green', VERIFIED: 'green', ACTIONED: 'green',
  PENDING_REVIEW: 'amber', SUBMITTED: 'blue', UNDER_REVIEW: 'amber', SHORTLISTED: 'blue', INTERVIEW: 'blue', CHANGES_REQUESTED: 'amber', OPEN: 'amber',
  REJECTED: 'red', SUSPENDED: 'red',
};
export const Badge = ({ tone, children }) => <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONES[tone] || TONES.slate}`}>{children}</span>;
export const StatusBadge = ({ status }) => <Badge tone={STATUS_TONE[status]}>{label(status)}</Badge>;

export function Pagination({ page, limit, total, onChange }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (pages <= 1) return null;
  return (
    <nav className="mt-6 flex items-center justify-between" aria-label="Pagination">
      <button className="btn-secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button>
      <span className="text-sm text-slate-600">Page {page} of {pages}</span>
      <button className="btn-secondary" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</button>
    </nav>
  );
}

export const PageTitle = ({ title, children }) => (
  <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold text-navy">{title}</h1><div className="flex gap-2">{children}</div></div>
);

// ----- toasts -----
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((message, type = 'success') => {
    const id = Math.random().toString(36).slice(2);
    setItems((l) => [...l, { id, message, type }]);
    setTimeout(() => setItems((l) => l.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2" aria-live="polite">
        {items.map((t) => <div key={t.id} role="status" className={`rounded-lg px-4 py-3 text-sm font-medium text-white shadow-lg ${t.type === 'error' ? 'bg-danger' : 'bg-success'}`}>{t.message}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

export function ConfirmDialog({ open, title, children, confirmLabel = 'Confirm', danger, busy, onConfirm, onCancel }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="card w-full max-w-md p-6">
        <h2 className="text-lg font-bold text-navy">{title}</h2>
        <div className="mt-3">{children}</div>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className={danger ? 'btn-danger' : 'btn-primary'} onClick={onConfirm} disabled={busy}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
