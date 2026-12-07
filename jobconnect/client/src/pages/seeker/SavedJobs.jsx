import { useState } from 'react';
import { Link } from 'react-router-dom';
import JobCard from '../../components/JobCard.jsx';
import { Badge, Empty, ErrorBox, PageTitle, Pagination, Spinner, useToast } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { useFetch } from '../../lib/hooks.js';

export default function SavedJobs() {
  const toast = useToast();
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch(() => api('/saved-jobs', { query: { page, limit: 10 } }), [page]);
  const remove = async (id) => { try { await api(`/saved-jobs/${id}`, { method: 'DELETE' }); reload(); } catch (e) { toast(e.message, 'error'); } };
  return (
    <div>
      <PageTitle title="Saved Jobs" />
      {loading ? <Spinner /> : <ErrorBox error={error} onRetry={reload} />}
      {data?.items.length === 0 && <Empty title="No saved jobs">Save jobs from search results to find them here. <Link to="/jobs" className="font-semibold text-action">Browse jobs</Link></Empty>}
      <div className="space-y-4">
        {data?.items.map((j) => <JobCard key={j.id} job={j} action={<div className="flex items-center gap-2">{!j.isOpen && <Badge tone="red">No longer open</Badge>}<button className="btn-secondary" onClick={() => remove(j.id)}>Remove</button></div>} />)}
      </div>
      {data && <Pagination page={page} limit={data.limit} total={data.total} onChange={setPage} />}
    </div>
  );
}
