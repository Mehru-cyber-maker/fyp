import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog, Empty, ErrorBox, Field, PageTitle, Pagination, Spinner, StatusBadge, useToast } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { fmtDate, label } from '../../lib/format.js';
import { useFetch } from '../../lib/hooks.js';

export default function Reports() {
  const toast = useToast();
  const [status, setStatus] = useState('OPEN'); const [page, setPage] = useState(1);
  const [t, setT] = useState(null); const [note, setNote] = useState(''); const [err, setErr] = useState('');
  const { data, loading, error, reload } = useFetch(() => api('/admin/reports', { query: { status, page, limit: 10 } }), [status, page]);
  const submit = async () => {
    try { await api(`/admin/reports/${t.id}`, { method: 'PATCH', body: { status: t.to, adminNote: note } }); toast('Report updated'); setT(null); setNote(''); setErr(''); reload(); }
    catch (e) { setErr(e.details?.adminNote || e.message); }
  };
  return (
    <div><PageTitle title="Reports" />
      <div className="mb-4 max-w-xs"><Field as="select" label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option>{['OPEN', 'REVIEWED', 'ACTIONED', 'DISMISSED'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</Field></div>
      {loading && !data ? <Spinner /> : <ErrorBox error={error} onRetry={reload} />}
      {data?.items.length === 0 && <Empty title="No reports" />}
      <ul className="space-y-3">{data?.items.map((r) => (
        <li key={r.id} className="card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-semibold text-navy">{r.reason}</p>
            <p className="text-sm text-slate-600">{label(r.targetType)}: {r.targetType === 'JOB' ? <Link className="text-action" to={`/jobs/${r.targetId}`}>{r.targetLabel || r.targetId}</Link> : (r.targetLabel || r.targetId)} · by {r.reporterEmail} · {fmtDate(r.createdAt)}</p></div><StatusBadge status={r.status} /></div>
          {r.details && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{r.details}</p>}
          {r.adminNote && <p className="mt-2 text-sm text-slate-500"><b>Admin note:</b> {r.adminNote}</p>}
          {r.status === 'OPEN' && <div className="mt-3 flex gap-2">{[['ACTIONED', 'Take action'], ['REVIEWED', 'Mark reviewed'], ['DISMISSED', 'Dismiss']].map(([to, text]) => <button key={to} className="btn-secondary" onClick={() => setT({ id: r.id, to })}>{text}</button>)}</div>}
        </li>))}</ul>
      {data && <Pagination page={page} limit={data.limit} total={data.total} onChange={setPage} />}
      <ConfirmDialog open={!!t} title={`Set report to ${label(t?.to)}`} onCancel={() => { setT(null); setErr(''); }} onConfirm={submit}>
        <Field as="textarea" rows={3} label="Admin note (required)" value={note} onChange={(e) => setNote(e.target.value)} error={err} maxLength={1000} />
        <p className="mt-2 text-xs text-slate-500">To remove a listing, reject it via Job Moderation or suspend the user; this only records your decision.</p>
      </ConfirmDialog>
    </div>
  );
}
