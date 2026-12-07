import { Link } from 'react-router-dom';
import JobCard from '../../components/JobCard.jsx';
import { Empty, ErrorBox, PageTitle, Spinner, StatusBadge } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { fmtDate } from '../../lib/format.js';
import { useFetch } from '../../lib/hooks.js';

export default function SeekerDashboard() {
  const { data: d, loading, error, reload } = useFetch(() => api('/seeker/dashboard'));
  if (loading) return <Spinner />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const stats = [['Applications', d.applicationCount, '/seeker/applications'], ['Saved jobs', d.savedJobs, '/seeker/saved'], ['Profile complete', `${d.profileCompletion}%`, '/seeker/profile']];
  return (
    <div className="space-y-6">
      <PageTitle title="Dashboard" />
      <div className="grid gap-4 sm:grid-cols-3">
        {stats.map(([t, v, to]) => <Link key={t} to={to} className="card p-5 hover:border-action"><p className="text-sm text-slate-500">{t}</p><p className="text-3xl font-bold text-navy">{v}</p></Link>)}
      </div>
      {d.profileCompletion < 100 && <div className="rounded-lg border border-warning/40 bg-amber-50 p-4 text-sm text-amber-900">Complete your profile and upload a resume to apply faster. <Link className="font-semibold underline" to="/seeker/profile">Update profile</Link></div>}
      <section><h2 className="mb-3 text-lg font-bold text-navy">Recent activity</h2>
        {d.recentApplications.length === 0 ? <Empty title="No applications yet">Find a job and apply. <Link to="/jobs" className="font-semibold text-action">Browse jobs</Link></Empty> : (
          <ul className="card divide-y divide-slate-100">{d.recentApplications.map((a) => <li key={a.id} className="flex items-center justify-between p-4"><div><p className="font-medium">{a.jobTitle}</p><p className="text-sm text-slate-500">{a.companyName} · updated {fmtDate(a.updatedAt)}</p></div><StatusBadge status={a.status} /></li>)}</ul>)}
      </section>
      <section><h2 className="mb-3 text-lg font-bold text-navy">Recommended jobs</h2>
        <div className="grid gap-4 md:grid-cols-2">{d.recommendedJobs.map((j) => <JobCard key={j.id} job={j} />)}</div></section>
    </div>
  );
}
