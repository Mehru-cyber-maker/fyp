import { useState } from 'react';
import { ConfirmDialog, Empty, ErrorBox, Field, PageTitle, Pagination, Spinner, StatusBadge, useToast } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { fmtDate } from '../../lib/format.js';
import { useFetch } from '../../lib/hooks.js';

export default function AdminUsers() {
  const toast = useToast();
  const [q, setQ] = useState(''); const [role, setRole] = useState(''); const [status, setStatus] = useState(''); const [page, setPage] = useState(1);
  const [target, setTarget] = useState(null); const [reason, setReason] = useState(''); const [err, setErr] = useState('');
  const { data, loading, error, reload } = useFetch(() => api('/admin/users', { query: { q, role, status, page, limit: 15 } }), [q, role, status, page]);
  const submit = async () => {
    try { await api(`/admin/users/${target.id}/status`, { method: 'PATCH', body: { status: target.next, reason } }); toast('Account updated'); setTarget(null); setReason(''); setErr(''); reload(); }
    catch (e) { setErr(e.details?.reason || e.message); }
  };
  return (
    <div><PageTitle title="Users" />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Field label="Search" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Name or email" />
        <Field as="select" label="Role" value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }}><option value="">All</option><option>SEEKER</option><option>EMPLOYER</option><option>ADMIN</option></Field>
        <Field as="select" label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option><option>ACTIVE</option><option>SUSPENDED</option></Field>
      </div>
      {loading && !data ? <Spinner /> : <ErrorBox error={error} onRetry={reload} />}
      {data?.items.length === 0 && <Empty title="No users match" />}
      {data?.items.length > 0 && (
        <div className="card overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-slate-600"><tr>{['Name', 'Email', 'Role', 'Company', 'Joined', 'Status', ''].map((h) => <th key={h} className="px-4 py-2 font-semibold">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{data.items.map((u) => (
            <tr key={u.id}><td className="px-4 py-2">{u.fullName || '—'}</td><td className="px-4 py-2">{u.email}</td><td className="px-4 py-2">{u.role}</td><td className="px-4 py-2">{u.companyName || '—'}</td><td className="px-4 py-2">{fmtDate(u.createdAt)}</td>
              <td className="px-4 py-2"><StatusBadge status={u.accountStatus} /></td>
              <td className="px-4 py-2 text-right">{u.role !== 'ADMIN' && <button className="btn-secondary" onClick={() => setTarget({ id: u.id, email: u.email, next: u.accountStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' })}>{u.accountStatus === 'ACTIVE' ? 'Suspend' : 'Reactivate'}</button>}</td></tr>))}</tbody></table></div>)}
      {data && <Pagination page={page} limit={data.limit} total={data.total} onChange={setPage} />}
      <ConfirmDialog open={!!target} title={`${target?.next === 'SUSPENDED' ? 'Suspend' : 'Reactivate'} ${target?.email}`} danger={target?.next === 'SUSPENDED'} onCancel={() => { setTarget(null); setErr(''); }} onConfirm={submit}>
        <Field as="textarea" rows={3} label="Reason (required, recorded in the audit log)" value={reason} onChange={(e) => setReason(e.target.value)} error={err} maxLength={500} />
      </ConfirmDialog>
    </div>
  );
}
