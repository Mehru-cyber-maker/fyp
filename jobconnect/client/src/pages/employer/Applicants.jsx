import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ConfirmDialog, Empty, ErrorBox, Field, PageTitle, Pagination, Spinner, StatusBadge, useToast } from '../../components/ui.jsx';
import { api, downloadFile } from '../../lib/api.js';
import { APP_STATUSES, NEXT_STATUS, fmtDate, label } from '../../lib/format.js';
import { useFetch } from '../../lib/hooks.js';

export default function Applicants() {
  const { jobId } = useParams();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const [change, setChange] = useState(null);
  const [note, setNote] = useState('');
  const { data, loading, error, reload } = useFetch(() => api(`/employer/jobs/${jobId}/applications`, { query: { status, page, limit: 10 } }), [jobId, status, page]);
  const detail = useFetch(() => (open ? api(`/applications/${open}`) : Promise.resolve(null)), [open]);

  const apply = async () => {
    try { await api(`/employer/applications/${change.id}/status`, { method: 'PATCH', body: { status: change.to, note: note || null } }); toast('Status updated'); setChange(null); setNote(''); reload(); }
    catch (e) { toast(e.message, 'error'); setChange(null); }
  };
  if (error && !data) return <ErrorBox error={error.status === 404 ? { message: 'Job not found.' } : error} onRetry={reload} />;
  return (
    <div>
      <PageTitle title={`Applicants${data ? ` · ${data.job.title}` : ''}`}><Link to="/employer/jobs" className="btn-secondary">Back to jobs</Link></PageTitle>
      <div className="mb-4 max-w-xs"><Field as="select" label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option>{APP_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</Field></div>
      {loading && !data ? <Spinner /> : null}
      {data?.items.length === 0 && <Empty title="No applicants yet" />}
      <ul className="space-y-3">
        {data?.items.map((a) => (
          <li key={a.id} className="card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><p className="font-semibold text-navy">{a.fullName}</p><p className="text-sm text-slate-600">{a.headline || '—'} · {a.location || 'Location not set'}</p><p className="text-xs text-slate-500">Applied {fmtDate(a.appliedAt)}{a.skills.length > 0 && ` · ${a.skills.join(', ')}`}</p></div>
              <StatusBadge status={a.status} />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button className="btn-secondary" onClick={() => setOpen(open === a.id ? null : a.id)}>{open === a.id ? 'Hide details' : 'View details'}</button>
              <button className="btn-secondary" onClick={() => downloadFile(`/resumes/${a.resumeId}/download`, `${a.fullName}-resume`).catch((e) => toast(e.message, 'error'))}>Download resume</button>
              {(NEXT_STATUS[a.status] || []).map((to) => <button key={to} className={to === 'REJECTED' ? 'btn-secondary text-danger' : 'btn-primary'} onClick={() => setChange({ id: a.id, to, name: a.fullName })}>{to === 'REJECTED' ? 'Reject' : `Move to ${label(to)}`}</button>)}
            </div>
            {open === a.id && (detail.loading ? <Spinner /> : detail.data && (
              <div className="mt-3 space-y-2 border-t border-slate-100 pt-3 text-sm">
                <p><b>Email:</b> {detail.data.applicant?.email} {detail.data.applicant?.phone && `· ${detail.data.applicant.phone}`}</p>
                {detail.data.applicant?.bio && <p className="whitespace-pre-wrap"><b>Summary:</b> {detail.data.applicant.bio}</p>}
                {detail.data.coverLetter && <p className="whitespace-pre-wrap"><b>Cover letter:</b> {detail.data.coverLetter}</p>}
                <p className="text-slate-500">History: {detail.data.history.map((h) => label(h.newStatus)).join(' → ')}</p>
              </div>))}
          </li>))}
      </ul>
      {data && <Pagination page={page} limit={data.limit} total={data.total} onChange={setPage} />}
      <ConfirmDialog open={!!change} title={`Update ${change?.name}`} confirmLabel="Update status" danger={change?.to === 'REJECTED'} onCancel={() => setChange(null)} onConfirm={apply}>
        <p className="mb-2 text-sm text-slate-600">New status: <b>{label(change?.to)}</b>. The candidate will be notified.</p>
        <Field as="textarea" rows={3} label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
      </ConfirmDialog>
    </div>
  );
}
