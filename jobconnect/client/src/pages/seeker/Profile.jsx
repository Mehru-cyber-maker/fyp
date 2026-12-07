import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog, ErrorBox, Field, PageTitle, Spinner, useToast, Badge } from '../../components/ui.jsx';
import { api, downloadFile } from '../../lib/api.js';
import { fmtDate } from '../../lib/format.js';
import { useFetch } from '../../lib/hooks.js';

export default function Profile() {
  const toast = useToast();
  const prof = useFetch(() => api('/seeker/profile'));
  const resumes = useFetch(() => api('/seeker/resumes'));
  const [f, setF] = useState(null);
  const [errors, setErrors] = useState({});
  const [skills, setSkills] = useState('');
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(null);
  const fileRef = useRef();

  useEffect(() => {
    if (prof.data) { setF({ ...prof.data }); setSkills(prof.data.skills.map((s) => s.name).join(', ')); }
  }, [prof.data]);

  if (prof.loading || !f) return prof.error ? <ErrorBox error={prof.error} onRetry={prof.reload} /> : <Spinner />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try {
      await api('/seeker/profile', { method: 'PATCH', body: { fullName: f.fullName, headline: f.headline || null, phone: f.phone || null, location: f.location || null, bio: f.bio || null, education: f.education, experience: f.experience } });
      await api('/seeker/skills', { method: 'PUT', body: { skills: [...new Set(skills.split(',').map((s) => s.trim()).filter(Boolean))] } });
      toast('Profile saved'); prof.reload();
    } catch (x) { setErrors(x.details || {}); toast(x.message, 'error'); } finally { setBusy(false); }
  };
  const upload = async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return toast('File is larger than 5 MB', 'error');
    const form = new FormData(); form.append('file', file);
    try { await api('/seeker/resumes', { method: 'POST', form }); toast('Resume uploaded'); resumes.reload(); prof.reload(); } catch (x) { toast(x.message, 'error'); }
  };
  const makeDefault = async (id) => { try { await api(`/seeker/resumes/${id}/default`, { method: 'PATCH' }); resumes.reload(); } catch (x) { toast(x.message, 'error'); } };
  const remove = async () => {
    try { await api(`/seeker/resumes/${del.id}`, { method: 'DELETE' }); toast('Resume deleted'); setDel(null); resumes.reload(); prof.reload(); } catch (x) { toast(x.message, 'error'); setDel(null); }
  };
  const upd = (key, i, k, v) => setF({ ...f, [key]: f[key].map((x, j) => (j === i ? { ...x, [k]: v } : x)) });

  return (
    <div className="space-y-6">
      <PageTitle title="Profile & Resume"><Badge tone={f.completion >= 80 ? 'green' : 'amber'}>{f.completion}% complete</Badge></PageTitle>
      <form onSubmit={save} className="card space-y-4 p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" value={f.fullName || ''} onChange={set('fullName')} error={errors.fullName} required />
          <Field label="Email" value={f.email} disabled />
          <Field label="Headline" value={f.headline || ''} onChange={set('headline')} error={errors.headline} maxLength={150} />
          <Field label="Phone" value={f.phone || ''} onChange={set('phone')} error={errors.phone} maxLength={30} />
          <Field label="Location" value={f.location || ''} onChange={set('location')} error={errors.location} maxLength={100} />
          <Field label="Skills" hint="Comma separated" value={skills} onChange={(e) => setSkills(e.target.value)} />
        </div>
        <Field as="textarea" rows={4} label="Summary" value={f.bio || ''} onChange={set('bio')} error={errors.bio} maxLength={2000} />

        <fieldset><legend className="label">Experience</legend>
          {f.experience.map((x, i) => (
            <div key={i} className="mb-2 grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
              <Field label="Title" value={x.title || ''} onChange={(e) => upd('experience', i, 'title', e.target.value)} />
              <Field label="Company" value={x.company || ''} onChange={(e) => upd('experience', i, 'company', e.target.value)} />
              <Field label="Start" placeholder="YYYY-MM" value={x.startDate || ''} onChange={(e) => upd('experience', i, 'startDate', e.target.value)} />
              <Field label="End" placeholder="YYYY-MM or blank" value={x.endDate || ''} onChange={(e) => upd('experience', i, 'endDate', e.target.value)} />
              <button type="button" className="text-sm text-danger sm:col-span-2 text-left" onClick={() => setF({ ...f, experience: f.experience.filter((_, j) => j !== i) })}>Remove</button>
            </div>))}
          <button type="button" className="btn-secondary" onClick={() => setF({ ...f, experience: [...f.experience, { title: '', company: '' }] })}>Add experience</button>
        </fieldset>
        <fieldset><legend className="label">Education</legend>
          {f.education.map((x, i) => (
            <div key={i} className="mb-2 grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
              <Field label="School" value={x.school || ''} onChange={(e) => upd('education', i, 'school', e.target.value)} />
              <Field label="Degree" value={x.degree || ''} onChange={(e) => upd('education', i, 'degree', e.target.value)} />
              <button type="button" className="text-sm text-danger text-left" onClick={() => setF({ ...f, education: f.education.filter((_, j) => j !== i) })}>Remove</button>
            </div>))}
          <button type="button" className="btn-secondary" onClick={() => setF({ ...f, education: [...f.education, { school: '' }] })}>Add education</button>
        </fieldset>
        {Object.keys(errors).length > 0 && <p role="alert" className="text-sm text-danger">Please fix: {Object.entries(errors).map(([k, v]) => `${k} (${v})`).join('; ')}</p>}
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
      </form>

      <section className="card p-6">
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-bold text-navy">Resumes</h2>
          <><input ref={fileRef} type="file" accept=".pdf,.doc,.docx" className="sr-only" onChange={upload} aria-label="Upload resume" /><button className="btn-primary" onClick={() => fileRef.current.click()}>Upload resume</button></></div>
        <p className="mb-3 text-xs text-slate-500">PDF, DOC or DOCX, up to 5 MB. Resumes are private and only shared with employers you apply to.</p>
        {resumes.loading ? <Spinner /> : <ErrorBox error={resumes.error} />}
        {resumes.data?.items.length === 0 && <p className="text-sm text-slate-500">No resume uploaded yet.</p>}
        <ul className="divide-y divide-slate-100">
          {resumes.data?.items.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div><p className="font-medium">{r.fileName} {r.isDefault && <Badge tone="green">Default</Badge>}</p><p className="text-xs text-slate-500">{(r.fileSize / 1024).toFixed(0)} KB · {fmtDate(r.createdAt)}</p></div>
              <div className="flex gap-2">
                <button className="btn-secondary" onClick={() => downloadFile(`/resumes/${r.id}/download`, r.fileName).catch((x) => toast(x.message, 'error'))}>Download</button>
                {!r.isDefault && <button className="btn-secondary" onClick={() => makeDefault(r.id)}>Make default</button>}
                <button className="btn-secondary text-danger" onClick={() => setDel(r)}>Delete</button>
              </div>
            </li>))}
        </ul>
      </section>
      <ConfirmDialog open={!!del} title="Delete resume?" danger confirmLabel="Delete" onCancel={() => setDel(null)} onConfirm={remove}>
        <p className="text-sm text-slate-600">{del?.fileName} will be permanently removed. Resumes already used in an application cannot be deleted.</p>
      </ConfirmDialog>
    </div>
  );
}
