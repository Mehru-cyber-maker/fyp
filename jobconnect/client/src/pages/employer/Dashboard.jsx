import { Link } from 'react-router-dom';
import { ErrorBox, PageTitle, Spinner, StatusBadge } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { fmtDate, label } from '../../lib/format.js';
import { useFetch } from '../../lib/hooks.js';

export default function EmployerDashboard() {
  const me = useFetch(() => api('/auth/me'));
  const { data: d, loading, error, reload } = useFetch(() => api('/employer/dashboard'));
  if (loading || me.loading) return <Spinner />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const j = d.jobsByStatus;
  const stats = [['Published jobs', j.PUBLISHED || 0], ['Pending review', j.PENDING_REVIEW || 0], ['Drafts', j.DRAFT || 0], ['Total applicants', d.totalApplications]];
  return (
    <div className="space-y-6">
      <PageTitle title="Employer Dashboard"><Link to="/employer/jobs/new" className="btn-primary">Post a Job</Link></PageTitle>
      {me.data && !me.data.hasCompany && <div className="rounded-lg border border-warning/40 bg-amber-50 p-4 text-sm text-amber-900">Create your company profile before posting jobs. <Link className="font-semibold underline" to="/employer/company">Create company profile</Link></div>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{stats.map(([t, v]) => <div key={t} className="card p-5"><p className="text-sm text-slate-500">{t}</p><p className="text-3xl font-bold text-navy">{v}</p></div>)}</div>
      <section><h2 className="mb-3 text-lg font-bold text-navy">Applications by status</h2>
        <div className="flex flex-wrap gap-2">{Object.entries(d.applicationsByStatus).map(([s, n]) => <span key={s} className="card px-3 py-1 text-sm">{label(s)}: <b>{n}</b></span>)}{!Object.keys(d.applicationsByStatus).length && <p className="text-sm text-slate-500">No applications yet.</p>}</div></section>
      <section><h2 className="mb-3 text-lg font-bold text-navy">Recent applicants</h2>
        <ul className="card divide-y divide-slate-100">{d.recentApplications.map((a) => <li key={a.id} className="flex items-center justify-between p-4"><div><p className="font-medium">{a.fullName}</p><p className="text-sm text-slate-500"><Link to={`/employer/jobs/${a.jobId}/applicants`} className="hover:underline">{a.jobTitle}</Link> · {fmtDate(a.appliedAt)}</p></div><StatusBadge status={a.status} /></li>)}
          {!d.recentApplications.length && <li className="p-4 text-sm text-slate-500">Nothing yet.</li>}</ul></section>
    </div>
  );
}
