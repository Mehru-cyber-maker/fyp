import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Badge, ConfirmDialog, ErrorBox, Field, Spinner, useToast } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { fmtDate, fmtSalary, label } from '../lib/format.js';
import { useFetch } from '../lib/hooks.js';

export default function JobDetail() {
  const { jobId } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const { data: job, loading, error, reload } = useFetch(() => api(`/jobs/${jobId}`, { auth: false }), [jobId]);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('');

  if (loading) return <Spinner />;
  if (error?.status === 404) return <div className="card p-10 text-center"><p className="font-semibold">This job is not available.</p><p className="text-sm text-slate-500">It may be closed, expired or removed.</p><Link to="/jobs" className="btn-primary mt-4">Find Jobs</Link></div>;
  if (error) return <ErrorBox error={error} onRetry={reload} />;

  const salary = fmtSalary(job);
  const apply = () => (!user ? nav('/login', { state: { from: `/jobs/${jobId}/apply` } }) : nav(`/jobs/${jobId}/apply`));
  const save = async () => { try { await api('/saved-jobs', { method: 'POST', body: { jobId } }); toast('Job saved'); } catch (e) { toast(e.message, 'error'); } };
  const report = async () => {
    try { await api('/reports', { method: 'POST', body: { targetType: 'JOB', targetId: jobId, reason } }); toast('Report submitted. Thank you.'); setReporting(false); setReason(''); }
    catch (e) { toast(e.details?.reason || e.message, 'error'); }
  };

  return (
    <div className="grid gap-6 md:grid-cols-[1fr_300px]">
      <article className="card p-6">
        <h1 className="text-2xl font-bold text-navy">{job.title}</h1>
        <p className="mt-1 text-slate-600"><Link to={`/companies/${job.company.id}`} className="font-medium hover:underline">{job.company.name}</Link>{job.location && ` · ${job.location}`}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {job.workplaceType && <Badge>{label(job.workplaceType)}</Badge>}{job.employmentType && <Badge>{label(job.employmentType)}</Badge>}
          {job.experienceLevel && <Badge>{label(job.experienceLevel)}</Badge>}{salary && <Badge tone="green">{salary}</Badge>}
        </div>
        <h2 className="mt-6 text-lg font-bold text-navy">About the role</h2>
        {/* Rendered as plain text (whitespace preserved) so stored content can never inject markup. */}
        <p className="mt-2 whitespace-pre-wrap text-slate-700">{job.description}</p>
        {job.skills.length > 0 && <><h2 className="mt-6 text-lg font-bold text-navy">Skills</h2><div className="mt-2 flex flex-wrap gap-2">{job.skills.map((s) => <Badge key={s.name} tone={s.isRequired ? 'blue' : 'slate'}>{s.name}</Badge>)}</div></>}
      </article>
      <aside className="space-y-4">
        <div className="card space-y-3 p-5">
          {(!user || user.role === 'SEEKER') ? (
            <><button className="btn-primary w-full" onClick={apply}>Apply Now</button>{user && <button className="btn-secondary w-full" onClick={save}>Save Job</button>}</>
          ) : <p className="text-sm text-slate-500">Sign in with a job seeker account to apply.</p>}
          <p className="text-xs text-slate-500">{job.deadline ? `Apply by ${fmtDate(job.deadline)}` : 'No deadline'} · Posted {fmtDate(job.publishedAt)}</p>
          {user && <button className="text-xs text-slate-500 underline" onClick={() => setReporting(true)}>Report this job</button>}
        </div>
        <div className="card p-5"><h2 className="font-bold text-navy">{job.company.name}</h2>{job.company.industry && <p className="text-sm text-slate-600">{job.company.industry}</p>}
          {job.company.description && <p className="mt-2 line-clamp-4 text-sm text-slate-600">{job.company.description}</p>}
          <Link to={`/companies/${job.company.id}`} className="mt-3 inline-block text-sm font-semibold text-action">View company & jobs</Link></div>
      </aside>
      <ConfirmDialog open={reporting} title="Report this job" confirmLabel="Submit report" onCancel={() => setReporting(false)} onConfirm={report}>
        <Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. Misleading or scam listing" />
      </ConfirmDialog>
    </div>
  );
}
