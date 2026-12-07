import { useState } from 'react';
import { ConfirmDialog, Empty, ErrorBox, Field, PageTitle, Pagination, Spinner, useToast } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { fmtDate, fmtSalary, label } from '../../lib/format.js';
import { useFetch } from '../../lib/hooks.js';

const TITLES = { APPROVE: 'Approve job', REJECT: 'Reject job', REQUEST_CHANGES: 'Request changes' };

export default function JobModeration() {
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [d, setD] = useState(null); const [reason, setReason] = useState(''); const [err, setErr] = useState('');
  const { data, loading, error, reload } = useFetch(() => api('/admin/jobs/pending', { query: { page, limit: 10 } }), [page]);
  const submit = async () => {
    try { await api(`/admin/jobs/${d.id}/review`, { method: 'PATCH', body: { decision: d.decision, reason: reason || undefined } }); toast('Decision recorded'); setD(null); setReason(''); setErr(''); reload(); }
    catch (e) { setErr(e.details?.reason || e.message); }
  };
  return (
    <div><PageTitle title="Job Moderation" />
      {loading && !data ? <Spinner /> : <ErrorBox error={error} onRetry={reload} />}
      {data?.items.length === 0 && <Empty title="Nothing waiting for review" />}
      <ul className="space-y-4">{data?.items.map((j) => (
        <li key={j.id} className="card p-5">
          <h2 className="text-lg font-semibold text-navy">{j.title}</h2>
          <p className="text-sm text-slate-600">{j.companyName} ({label(j.verificationStatus)}) · {j.location || 'No location'} · {j.categoryName || 'No category'}</p>
          <p className="text-xs text-slate-500">{[j.workplaceType, j.employmentType, j.experienceLevel].filter(Boolean).map(label).join(' · ')}{fmtSalary(j) && ` · ${fmtSalary(j)}`} · submitted {fmtDate(j.updatedAt)}</p>
          <p className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap text-sm text-slate-700">{j.description}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => setD({ id: j.id, decision: 'APPROVE', title: j.title })}>Approve</button>
            <button className="btn-secondary" onClick={() => setD({ id: j.id, decision: 'REQUEST_CHANGES', title: j.title })}>Request changes</button>
            <button className="btn-secondary text-danger" onClick={() => setD({ id: j.id, decision: 'REJECT', title: j.title })}>Reject</button>
          </div></li>))}</ul>
      {data && <Pagination page={page} limit={data.limit} total={data.total} onChange={setPage} />}
      <ConfirmDialog open={!!d} title={`${d ? TITLES[d.decision] : ''}: ${d?.title}`} danger={d?.decision === 'REJECT'} onCancel={() => { setD(null); setErr(''); }} onConfirm={submit}>
        <Field as="textarea" rows={3} label={d?.decision === 'APPROVE' ? 'Note (optional)' : 'Reason (required, shown to the employer)'} value={reason} onChange={(e) => setReason(e.target.value)} error={err} maxLength={1000} />
      </ConfirmDialog>
    </div>
  );
}
