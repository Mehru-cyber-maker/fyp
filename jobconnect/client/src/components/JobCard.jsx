import { Link } from 'react-router-dom';
import { Badge } from './ui.jsx';
import { fmtDate, fmtSalary, label } from '../lib/format.js';

export default function JobCard({ job, action }) {
  const salary = fmtSalary(job);
  return (
    <article className="card p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold text-navy"><Link to={`/jobs/${job.id}`} className="hover:underline">{job.title}</Link></h3>
          <p className="text-sm text-slate-600"><Link to={`/companies/${job.company.id}`} className="hover:underline">{job.company.name}</Link>{job.location && ` · ${job.location}`}</p>
        </div>
        {action}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {job.workplaceType && <Badge>{label(job.workplaceType)}</Badge>}
        {job.employmentType && <Badge>{label(job.employmentType)}</Badge>}
        {job.experienceLevel && <Badge>{label(job.experienceLevel)}</Badge>}
        {salary && <Badge tone="green">{salary}</Badge>}
      </div>
      {job.skills?.length > 0 && <p className="mt-3 text-xs text-slate-500">{job.skills.map((s) => s.name).join(' · ')}</p>}
      <p className="mt-2 text-xs text-slate-400">Posted {fmtDate(job.publishedAt)}{job.deadline && ` · Apply by ${fmtDate(job.deadline)}`}</p>
    </article>
  );
}
