import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog, Empty, ErrorBox, PageTitle, Pagination, Spinner, StatusBadge, useToast } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { fmtDate } from '../../lib/format.js';
import { useFetch } from '../../lib/hooks.js';

const STATUSES = ['', 'DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'CHANGES_REQUESTED', 'REJECTED', 'CLOSED', 'ARCHIVED'];

export default function ManageJobs() {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [confirm, setConfirm] = useState(null);
  const { data, loading, error, reload } = useFetch(() => api('/employer/jobs', { query: { status, page, limit: 10 } }), [status, page]);
  const act = async (id, action, msg) => {
    try { const r = await api(`/employer/jobs/${id}/${action}`, { method: 'POST', body: action === 'close' ? {} : undefined }); toast(msg || 'Done'); reload(); return r; }
    catch (e) { toast(e.details ? Object.values(e.details).join(', ') : e.message, 'error'); }
  };
  const run = async () => { await act(confirm.id, confirm.action, confirm.done); setConfirm(null); };
  return (
    <div>
      <PageTitle title="Manage Jobs"><Link to="/employer/jobs/new" className="btn-primary">Post a Job</Link></PageTitle>
      <div className="mb-4 max-w-xs"><label className="label" htmlFor="st">Status</label>
        <select id="st" className="input" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>{STATUSES.map((s) => <option key={s} value={s}>{s ? s.replace('_', ' ').toLowerCase() : 'All (except archived)'}</option>)}</select></div>
      {loading ? <Spinner /> : <ErrorBox error={error} onRetry={reload} />}
      {data?.items.length === 0 && <Empty title="No jobs yet">Post your first job to start receiving applications.</Empty>}
      <ul className="space-y-3">
        {data?.items.map((j) => (
          <li key={j.id} className="card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><p className="font-semibold text-navy">{j.title}</p><p className="text-sm text-slate-500">{j.applicationCount} applicant{j.applicationCount === 1 ? '' : 's'} · updated {fmtDate(j.updatedAt)}{j.deadline && ` · deadline ${fmtDate(j.deadline)}`}</p></div>
              <div className="flex items-center gap-2"><StatusBadge status={j.status} />{j.isExpired && <span className="text-xs font-semibold text-danger">Expired</span>}</div>
            </div>
            {j.reviewNote && <p className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-900"><b>Admin note:</b> {j.reviewNote}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <Link className="btn-secondary" to={`/employer/jobs/${j.id}/applicants`}>Applicants</Link>
              {['DRAFT', 'CHANGES_REQUESTED', 'REJECTED'].includes(j.status) && <Link className="btn-secondary" to={`/employer/jobs/${j.id}/edit`}>Edit</Link>}
              {['DRAFT', 'CHANGES_REQUESTED'].includes(j.status) && <button className="btn-primary" onClick={() => act(j.id, 'publish', 'Submitted')}>Publish</button>}
              {j.status === 'PUBLISHED' && <button className="btn-secondary" onClick={() => setConfirm({ id: j.id, action: 'close', title: 'Close this job?', text: 'It will stop accepting applications and disappear from search.', done: 'Job closed' })}>Close</button>}
              {!['PUBLISHED', 'PENDING_REVIEW', 'ARCHIVED'].includes(j.status) && <button className="btn-secondary" onClick={() => setConfirm({ id: j.id, action: 'archive', title: 'Archive this job?', text: 'It will be hidden from your list but its history is kept.', done: 'Job archived' })}>Archive</button>}
            </div>
          </li>))}
      </ul>
      {data && <Pagination page={page} limit={data.limit} total={data.total} onChange={setPage} />}
      <ConfirmDialog open={!!confirm} title={confirm?.title} onCancel={() => setConfirm(null)} onConfirm={run}><p className="text-sm text-slate-600">{confirm?.text}</p></ConfirmDialog>
    </div>
  );
}
