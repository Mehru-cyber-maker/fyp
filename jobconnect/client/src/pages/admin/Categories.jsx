import { useState } from 'react';
import { Badge, ErrorBox, Field, PageTitle, Spinner, useToast } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { useFetch } from '../../lib/hooks.js';

export default function Categories() {
  const toast = useToast();
  const { data, loading, error, reload } = useFetch(() => api('/admin/categories'));
  const [name, setName] = useState(''); const [err, setErr] = useState('');
  const add = async (e) => {
    e.preventDefault(); setErr('');
    try { await api('/admin/categories', { method: 'POST', body: { name } }); setName(''); toast('Category created'); reload(); } catch (x) { setErr(x.details?.name || x.message); }
  };
  const toggle = async (c) => { try { await api(`/admin/categories/${c.id}`, { method: 'PATCH', body: { isActive: !c.isActive } }); reload(); } catch (x) { toast(x.message, 'error'); } };
  return (
    <div><PageTitle title="Categories" />
      <form onSubmit={add} className="mb-6 flex max-w-lg items-start gap-2"><Field label="New category" value={name} onChange={(e) => setName(e.target.value)} error={err} maxLength={80} className="flex-1" /><button className="btn-primary mt-6">Add</button></form>
      {loading ? <Spinner /> : <ErrorBox error={error} onRetry={reload} />}
      <ul className="card divide-y divide-slate-100">{data?.items.map((c) => (
        <li key={c.id} className="flex items-center justify-between p-4"><div><p className="font-medium">{c.name}</p><p className="text-xs text-slate-500">{c.jobCount} job{c.jobCount === 1 ? '' : 's'}</p></div>
          <div className="flex items-center gap-3">{c.isActive ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}<button className="btn-secondary" onClick={() => toggle(c)}>{c.isActive ? 'Deactivate' : 'Activate'}</button></div></li>))}</ul>
    </div>
  );
}
