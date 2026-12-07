import { useState } from 'react';
import { Empty, ErrorBox, PageTitle, Pagination, Spinner } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';
import { useFetch } from '../lib/hooks.js';

export default function Notifications() {
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch(() => api('/notifications', { query: { page, limit: 15 } }), [page]);
  const read = async (id) => { await api(`/notifications/${id}/read`, { method: 'PATCH' }); reload(); };
  const readAll = async () => { await api('/notifications/read-all', { method: 'POST' }); reload(); };
  return (
    <div>
      <PageTitle title="Notifications">{data?.unread > 0 && <button className="btn-secondary" onClick={readAll}>Mark all as read</button>}</PageTitle>
      {loading && !data ? <Spinner /> : <ErrorBox error={error} onRetry={reload} />}
      {data?.items.length === 0 && <Empty title="You're all caught up" />}
      <ul className="space-y-2">
        {data?.items.map((n) => (
          <li key={n.id} className={`card flex items-start justify-between gap-3 p-4 ${n.isRead ? '' : 'border-action/40 bg-blue-50/40'}`}>
            <div><p className="font-semibold text-navy">{n.title}</p><p className="text-sm text-slate-700">{n.message}</p><p className="mt-1 text-xs text-slate-400">{fmtDate(n.createdAt)}</p></div>
            {!n.isRead && <button className="btn-secondary shrink-0" onClick={() => read(n.id)}>Mark read</button>}
          </li>
        ))}
      </ul>
      {data && <Pagination page={page} limit={data.limit} total={data.total} onChange={setPage} />}
    </div>
  );
}
