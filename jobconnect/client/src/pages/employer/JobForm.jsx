import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ErrorBox, Field, PageTitle, Spinner, useToast } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { useFetch } from '../../lib/hooks.js';

const EMPTY = { title: '', categoryId: '', description: '', location: '', workplaceType: '', employmentType: '', experienceLevel: '', salaryMin: '', salaryMax: '', salaryCurrency: 'USD', deadline: '', skills: '' };
const OPTS = {
  workplaceType: ['ONSITE', 'HYBRID', 'REMOTE'], employmentType: ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP', 'TEMPORARY'], experienceLevel: ['ENTRY', 'MID', 'SENIOR', 'LEAD'],
};
const nice = (s) => s.replace('_', ' ').toLowerCase();

export default function JobForm() {
  const { jobId } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const cats = useFetch(() => api('/categories', { auth: false }));
  const existing = useFetch(() => (jobId ? api(`/employer/jobs/${jobId}`) : Promise.resolve(null)), [jobId]);
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const j = existing.data;
    if (j) setF({ ...EMPTY, title: j.title, categoryId: j.categoryId || '', description: j.description, location: j.location || '', workplaceType: j.workplaceType || '', employmentType: j.employmentType || '',
      experienceLevel: j.experienceLevel || '', salaryMin: j.salaryMin ?? '', salaryMax: j.salaryMax ?? '', salaryCurrency: j.salaryCurrency || 'USD', deadline: j.deadline || '', skills: j.skills.map((s) => s.name).join(', ') });
  }, [existing.data]);

  if (existing.loading || cats.loading) return <Spinner />;
  if (existing.error) return <ErrorBox error={existing.error} />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const body = () => ({
    title: f.title, description: f.description, categoryId: f.categoryId || null, location: f.location || null,
    workplaceType: f.workplaceType || null, employmentType: f.employmentType || null, experienceLevel: f.experienceLevel || null,
    salaryMin: f.salaryMin === '' ? null : Number(f.salaryMin), salaryMax: f.salaryMax === '' ? null : Number(f.salaryMax),
    salaryCurrency: f.salaryMin === '' && f.salaryMax === '' ? null : f.salaryCurrency, deadline: f.deadline || null,
    skills: [...new Set(f.skills.split(',').map((s) => s.trim()).filter(Boolean))],
  });
  const save = async (publish) => {
    setBusy(true); setErrors({});
    try {
      const saved = await api(jobId ? `/employer/jobs/${jobId}` : '/employer/jobs', { method: jobId ? 'PATCH' : 'POST', body: body() });
      if (publish) { const r = await api(`/employer/jobs/${saved.id}/publish`, { method: 'POST' }); toast(r.status === 'PUBLISHED' ? 'Job published' : 'Submitted for admin review'); }
      else toast('Draft saved');
      nav('/employer/jobs');
    } catch (x) { setErrors(x.details || {}); toast(x.message, 'error'); } finally { setBusy(false); }
  };

  return (
    <div><PageTitle title={jobId ? 'Edit Job' : 'Post a Job'} />
      {existing.data?.reviewNote && <p className="mb-4 rounded bg-amber-50 p-3 text-sm text-amber-900"><b>Admin note:</b> {existing.data.reviewNote}</p>}
      <form className="card max-w-3xl space-y-4 p-6" onSubmit={(e) => { e.preventDefault(); save(true); }}>
        <Field label="Job title" value={f.title} onChange={set('title')} error={errors.title} maxLength={150} required />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field as="select" label="Category" value={f.categoryId} onChange={set('categoryId')} error={errors.categoryId}><option value="">Select…</option>{cats.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Field>
          <Field label="Location" value={f.location} onChange={set('location')} error={errors.location} />
          {Object.entries(OPTS).map(([k, list]) => (
            <Field key={k} as="select" label={k === 'workplaceType' ? 'Workplace' : k === 'employmentType' ? 'Job type' : 'Experience'} value={f[k]} onChange={set(k)} error={errors[k]}>
              <option value="">Select…</option>{list.map((o) => <option key={o} value={o}>{nice(o)}</option>)}</Field>))}
          <Field label="Salary min" type="number" min="0" value={f.salaryMin} onChange={set('salaryMin')} error={errors.salaryMin} />
          <Field label="Salary max" type="number" min="0" value={f.salaryMax} onChange={set('salaryMax')} error={errors.salaryMax} />
          <Field label="Currency" maxLength={3} value={f.salaryCurrency} onChange={set('salaryCurrency')} error={errors.salaryCurrency} />
          <Field label="Application deadline" type="date" value={f.deadline} onChange={set('deadline')} error={errors.deadline} />
        </div>
        <Field as="textarea" rows={8} label="Description" value={f.description} onChange={set('description')} error={errors.description} maxLength={10000} required hint="Plain text. Include responsibilities, requirements and benefits." />
        <Field label="Skills" hint="Comma separated" value={f.skills} onChange={set('skills')} error={errors.skills} />
        <div className="flex gap-2"><button type="button" className="btn-secondary" disabled={busy} onClick={() => save(false)}>Save Draft</button><button className="btn-primary" disabled={busy}>Publish Job</button></div>
      </form>
    </div>
  );
}
