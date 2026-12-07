import { useSearchParams } from 'react-router-dom';
import JobCard from '../components/JobCard.jsx';
import JobSearchBar from '../components/JobSearchBar.jsx';
import { Empty, ErrorBox, Field, Pagination, Spinner } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useFetch } from '../lib/hooks.js';
import { useAuth } from '../lib/auth.jsx';
import { useToast } from '../components/ui.jsx';

const FILTERS = [
  ['workplaceType', 'Workplace', ['ONSITE', 'HYBRID', 'REMOTE']],
  ['employmentType', 'Job type', ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP', 'TEMPORARY']],
  ['experienceLevel', 'Experience', ['ENTRY', 'MID', 'SENIOR', 'LEAD']],
];

export default function Jobs() {
  const [sp, setSp] = useSearchParams(); // search state lives in the URL so it can be shared
  const { user } = useAuth();
  const toast = useToast();
  const params = Object.fromEntries(sp);
  const page = Number(params.page) || 1;
  const cats = useFetch(() => api('/categories', { auth: false }));
  const { data, loading, error, reload } = useFetch(() => api('/jobs', { auth: false, query: { ...params, limit: 10 } }), [sp.toString()]);

  const set = (k, v) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); n.delete('page'); setSp(n); };
  const save = async (id) => {
    try { await api('/saved-jobs', { method: 'POST', body: { jobId: id } }); toast('Job saved'); } catch (e) { toast(e.message, 'error'); }
  };

  return (
    <div className="space-y-6">
      <JobSearchBar key={`${params.q}|${params.location}`} initial={params} />
      <div className="grid gap-6 md:grid-cols-[240px_1fr]">
        <aside className="card h-fit space-y-4 p-4" aria-label="Filters">
          {FILTERS.map(([k, text, opts]) => (
            <Field key={k} as="select" label={text} value={params[k] || ''} onChange={(e) => set(k, e.target.value)}>
              <option value="">Any</option>{opts.map((o) => <option key={o} value={o}>{o.replace('_', ' ').toLowerCase()}</option>)}
            </Field>
          ))}
          <Field as="select" label="Category" value={params.categoryId || ''} onChange={(e) => set('categoryId', e.target.value)}>
            <option value="">Any</option>{cats.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Field>
          <Field label="Min salary" type="number" min="0" value={params.salaryMin || ''} onChange={(e) => set('salaryMin', e.target.value)} />
          <Field as="select" label="Sort by" value={params.sort || 'newest'} onChange={(e) => set('sort', e.target.value)}>
            <option value="newest">Newest</option><option value="salary_desc">Highest salary</option><option value="deadline">Closing soon</option>
          </Field>
          <button className="btn-secondary w-full" onClick={() => setSp(new URLSearchParams())}>Clear filters</button>
        </aside>
        <section aria-live="polite">
          {loading ? <Spinner /> : <ErrorBox error={error} onRetry={reload} />}
          {data && <p className="mb-3 text-sm text-slate-600">{data.total} job{data.total === 1 ? '' : 's'} found</p>}
          {data?.items.length === 0 && <Empty title="No jobs match your search">Try removing a filter or searching for something broader.</Empty>}
          <div className="space-y-4">
            {data?.items.map((j) => <JobCard key={j.id} job={j} action={user?.role === 'SEEKER' && <button className="btn-secondary" onClick={() => save(j.id)}>Save</button>} />)}
          </div>
          {data && <Pagination page={page} limit={data.limit} total={data.total} onChange={(p) => { const n = new URLSearchParams(sp); n.set('page', p); setSp(n); window.scrollTo(0, 0); }} />}
        </section>
      </div>
    </div>
  );
}
