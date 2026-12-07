import { useState } from 'react';
import { Empty, ErrorBox, Field, PageTitle, Pagination, Spinner } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { fmtDate } from '../../lib/format.js';
import { useFetch } from '../../lib/hooks.js';

export default function AuditLogs() {
  const [action, setAction] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch(() => api('/admin/audit-logs', { query: { action, from, to, page, limit: 20 } }), [action, from, to, page]);
  return (
    <div><PageTitle title="Audit Log" />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Field label="Action" placeholder="e.g. JOB_APPROVE" value={action} onChange={(e) => { setAction(e.target.value.trim()); setPage(1); }} />
        <Field label="From" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
        <Field label="To" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
      </div>
      {loading && !data ? <Spinner /> : <ErrorBox error={error} onRetry={reload} />}
      {data?.items.length === 0 && <Empty title="No audit entries" />}
      {data?.items.length > 0 && <div className="card overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-slate-600"><tr>{['When', 'Actor', 'Action', 'Entity', 'Details'].map((h) => <th key={h} className="px-4 py-2 font-semibold">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">{data.items.map((l) => <tr key={l.id}><td className="whitespace-nowrap px-4 py-2">{new Date(l.createdAt).toLocaleString()}</td><td className="px-4 py-2">{l.actorEmail || '—'}</td><td className="px-4 py-2 font-mono text-xs">{l.action}</td><td className="px-4 py-2">{l.entityType}</td><td className="max-w-xs truncate px-4 py-2 font-mono text-xs" title={JSON.stringify(l.details)}>{JSON.stringify(l.details)}</td></tr>)}</tbody></table></div>}
      {data && <Pagination page={page} limit={data.limit} total={data.total} onChange={setPage} />}
    </div>
  );
}
