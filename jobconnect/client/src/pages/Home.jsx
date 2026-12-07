import { Link } from 'react-router-dom';
import JobCard from '../components/JobCard.jsx';
import JobSearchBar from '../components/JobSearchBar.jsx';
import { ErrorBox, Spinner } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useFetch } from '../lib/hooks.js';

export default function Home() {
  const cats = useFetch(() => api('/categories', { auth: false }));
  const jobs = useFetch(() => api('/jobs', { auth: false, query: { limit: 6 } }));
  return (
    <div className="space-y-12">
      <section className="rounded-2xl bg-navy px-6 py-14 text-center text-white">
        <h1 className="text-3xl font-bold md:text-4xl">Find your next opportunity</h1>
        <p className="mx-auto mt-3 max-w-xl text-slate-300">Search jobs by keyword and location, or post a vacancy and reach candidates.</p>
        <div className="mx-auto mt-8 max-w-3xl"><JobSearchBar /></div>
      </section>
      <section>
        <h2 className="mb-4 text-xl font-bold text-navy">Browse by category</h2>
        {cats.loading ? <Spinner /> : <ErrorBox error={cats.error} onRetry={cats.reload} />}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {cats.data?.items.map((c) => <Link key={c.id} to={`/jobs?categoryId=${c.id}`} className="card p-4 text-sm font-semibold text-navy hover:border-action">{c.name}</Link>)}
        </div>
      </section>
      <section>
        <h2 className="mb-4 text-xl font-bold text-navy">Latest jobs</h2>
        {jobs.loading ? <Spinner /> : <ErrorBox error={jobs.error} onRetry={jobs.reload} />}
        {jobs.data?.items.length === 0 && <p className="text-slate-500">No jobs are published yet.</p>}
        <div className="grid gap-4 md:grid-cols-2">{jobs.data?.items.map((j) => <JobCard key={j.id} job={j} />)}</div>
      </section>
      <section className="grid gap-4 md:grid-cols-2">
        <div className="card p-6"><h3 className="text-lg font-bold text-navy">Looking for work?</h3><p className="mt-1 text-sm text-slate-600">Create a profile, upload your resume and apply in minutes.</p><Link to="/register?role=SEEKER" className="btn-primary mt-4">Create seeker account</Link></div>
        <div className="card p-6"><h3 className="text-lg font-bold text-navy">Hiring?</h3><p className="mt-1 text-sm text-slate-600">Publish jobs and manage applicants in one place.</p><Link to="/register?role=EMPLOYER" className="btn-secondary mt-4">Create employer account</Link></div>
      </section>
    </div>
  );
}
