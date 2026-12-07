import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog, Empty, ErrorBox, PageTitle, Pagination, Spinner, StatusBadge, useToast } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { fmtDate, label } from '../../lib/format.js';
import { useFetch } from '../../lib/hooks.js';

const TABS = [['', 'All'], ['SUBMITTED', 'Submitted'], ['UNDER_REVIEW', 'In review'], ['SHORTLISTED', 'Shortlisted'], ['INTERVIEW', 'Interview'], ['OFFER', 'Offer'], ['HIRED', 'Hired'], ['REJECTED', 'Rejected'], ['WITHDRAWN', 'Withdrawn']];
const CAN_WITHDRAW = ['SUBMITTED', 'UNDER_REVIEW', 'SHORTLISTED', 'INTERVIEW', 'OFFER'];

export default function MyApplications() {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [w, setW] = useState(null);
  const [open, setOpen] = useState(null);
  const { data, loading, error, reload } = useFetch(() => api('/applications/me', { query: { status, page, limit: 10 } }), [status, page]);
  const detail = useFetch(() => (open ? api(`/applications/${open}`) : Promise.resolve(null)), [open]);
  const withdraw = async () => {
    try { await api(`/applications/${w.id}/withdraw`, { method: 'POST', body: {} }); toast('Application withdrawn'); setW(null); reload(); } catch (e) { toast(e.message, 'error'); setW(null); }
  };
  return (
    <div>
      <PageTitle title="My Applications" />
      <div className="mb-4 flex flex-wrap gap-2" role="tablist">
        {TABS.map(([v, t]) => <button key={v} role="tab" aria-selected={status === v} onClick={() => { setStatus(v); setPage(1); }} className={`rounded-full px-3 py-1 text-sm font-medium ${status === v ? 'bg-action text-white' : 'bg-white border border-slate-300'}`}>{t}</button>)}
      </div>
      {loading ? <Spinner /> : <ErrorBox error={error} onRetry={reload} />}
      {data?.items.length === 0 && <Empty title="No applications here">Find a job and apply. <Link to="/jobs" className="font-semibold text-action">Browse jobs</Link></Empty>}
      <ul className="space-y-3">
        {data?.items.map((a) => (
          <li key={a.id} className="card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><Link to={`/jobs/${a.jobId}`} className="font-semibold text-navy hover:underline">{a.jobTitle}</Link><p className="text-sm text-slate-600">{a.companyName} · applied {fmtDate(a.appliedAt)} · updated {fmtDate(a.updatedAt)}</p></div>
              <div className="flex items-center gap-2"><StatusBadge status={a.status} />
                <button className="btn-secondary" onClick={() => setOpen(open === a.id ? null : a.id)}>{open === a.id ? 'Hide' : 'Details'}</button>
                {CAN_WITHDRAW.includes(a.status) && <button className="btn-secondary text-danger" onClick={() => setW(a)}>Withdraw</button>}</div>
            </div>
            {open === a.id && (detail.loading ? <Spinner /> : detail.data && (
              <div className="mt-3 border-t border-slate-100 pt-3 text-sm">
                <p><b>Resume:</b> {detail.data.resumeName}</p>
                {detail.data.coverLetter && <p className="mt-1 whitespace-pre-wrap"><b>Cover letter:</b> {detail.data.coverLetter}</p>}
                <ol className="mt-2 space-y-1">{detail.data.history.map((h, i) => <li key={i} className="text-slate-600">{fmtDate(h.createdAt)} — {label(h.newStatus)}{h.note && ` (${h.note})`}</li>)}</ol>
              </div>))}
          </li>))}
      </ul>
      {data && <Pagination page={page} limit={data.limit} total={data.total} onChange={setPage} />}
      <ConfirmDialog open={!!w} title="Withdraw application?" danger confirmLabel="Withdraw" onCancel={() => setW(null)} onConfirm={withdraw}>
        <p className="text-sm text-slate-600">Your application for {w?.jobTitle} will be withdrawn. You cannot re-apply to the same job.</p>
      </ConfirmDialog>
    </div>
  );
}
