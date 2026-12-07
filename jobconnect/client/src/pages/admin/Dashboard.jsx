import { Link } from 'react-router-dom';
import { ErrorBox, PageTitle, Spinner } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { label } from '../../lib/format.js';
import { useFetch } from '../../lib/hooks.js';

export default function AdminDashboard() {
  const { data: d, loading, error, reload } = useFetch(() => api('/admin/dashboard'));
  if (loading) return <Spinner />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const cards = [
    ['Pending job reviews', d.pendingJobs, '/admin/jobs'], ['Open reports', d.openReports, '/admin/reports'],
    ['Seekers', d.usersByRole.SEEKER || 0, '/admin/users'], ['Employers', d.usersByRole.EMPLOYER || 0, '/admin/users'],
    ['Applications', d.totalApplications, null], ['Published jobs', d.jobsByStatus.PUBLISHED || 0, null],
  ];
  return (
    <div className="space-y-6"><PageTitle title="Admin Dashboard" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{cards.map(([t, v, to]) => {
        const body = <><p className="text-sm text-slate-500">{t}</p><p className="text-3xl font-bold text-navy">{v}</p></>;
        return to ? <Link key={t} to={to} className="card p-5 hover:border-action">{body}</Link> : <div key={t} className="card p-5">{body}</div>;
      })}</div>
      <section className="card p-5"><h2 className="mb-2 font-bold text-navy">Jobs by status</h2><div className="flex flex-wrap gap-2 text-sm">{Object.entries(d.jobsByStatus).map(([s, n]) => <span key={s} className="rounded bg-slate-100 px-2 py-1">{label(s)}: <b>{n}</b></span>)}</div></section>
    </div>
  );
}
