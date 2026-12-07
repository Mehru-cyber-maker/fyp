import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import JobCard from '../components/JobCard.jsx';
import { Empty, ErrorBox, Field, Pagination, Spinner } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useFetch } from '../lib/hooks.js';

export function Companies() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch(() => api('/companies', { auth: false, query: { q, page, limit: 12 } }), [q, page]);
  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold text-navy">Companies</h1>
      <Field label="Search companies" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} maxLength={100} className="mb-4 max-w-sm" />
      {loading ? <Spinner /> : <ErrorBox error={error} onRetry={reload} />}
      {data?.items.length === 0 && <Empty title="No companies found" />}
      <div className="grid gap-4 md:grid-cols-3">
        {data?.items.map((c) => (
          <Link key={c.id} to={`/companies/${c.id}`} className="card p-5 hover:border-action">
            <h2 className="font-semibold text-navy">{c.name}</h2>
            <p className="text-sm text-slate-600">{[c.industry, c.location].filter(Boolean).join(' · ')}</p>
            <p className="mt-2 text-xs text-slate-500">{c.openJobs} open job{c.openJobs === 1 ? '' : 's'}</p>
          </Link>
        ))}
      </div>
      {data && <Pagination page={page} limit={data.limit} total={data.total} onChange={setPage} />}
    </div>
  );
}

export function CompanyDetail() {
  const { companyId } = useParams();
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch(() => api(`/companies/${companyId}`, { auth: false, query: { page, limit: 10 } }), [companyId, page]);
  if (loading && !data) return <Spinner />;
  if (error) return <ErrorBox error={error.status === 404 ? { message: 'Company not found.' } : error} onRetry={reload} />;
  const { company: c, jobs } = data;
  return (
    <div className="space-y-6">
      <div className="card p-6"><h1 className="text-2xl font-bold text-navy">{c.name}</h1>
        <p className="text-slate-600">{[c.industry, c.location].filter(Boolean).join(' · ')}</p>
        {c.website && <a href={c.website} rel="noopener noreferrer nofollow" target="_blank" className="text-sm font-semibold text-action">{c.website}</a>}
        {c.description && <p className="mt-3 whitespace-pre-wrap text-slate-700">{c.description}</p>}</div>
      <h2 className="text-xl font-bold text-navy">Open jobs ({jobs.total})</h2>
      {jobs.items.length === 0 && <Empty title="No open jobs right now" />}
      <div className="space-y-4">{jobs.items.map((j) => <JobCard key={j.id} job={j} />)}</div>
      <Pagination page={jobs.page} limit={jobs.limit} total={jobs.total} onChange={setPage} />
    </div>
  );
}
