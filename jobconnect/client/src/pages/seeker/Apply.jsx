import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrorBox, Field, Spinner, useToast } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { useFetch } from '../../lib/hooks.js';

export default function Apply() {
  const { jobId } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const job = useFetch(() => api(`/jobs/${jobId}`, { auth: false }), [jobId]);
  const resumes = useFetch(() => api('/seeker/resumes'));
  const profile = useFetch(() => api('/seeker/profile'));
  const [resumeId, setResumeId] = useState('');
  const [cover, setCover] = useState('');
  const [step, setStep] = useState('form'); // form -> review (confirmation step before submitting)
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  if (job.loading || resumes.loading || profile.loading) return <Spinner />;
  if (job.error) return <ErrorBox error={job.error.status === 404 ? { message: 'This job is closed or no longer available, so applications are not accepted.' } : job.error} />;
  const list = resumes.data?.items || [];
  const chosen = list.find((r) => r.id === (resumeId || list.find((x) => x.isDefault)?.id));
  const j = job.data;

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      await api(`/jobs/${jobId}/applications`, { method: 'POST', body: { resumeId: chosen.id, coverLetter: cover || null } });
      toast('Application submitted'); nav('/seeker/applications');
    } catch (e) { setErr(e); setStep('form'); } finally { setBusy(false); }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-bold text-navy">Apply: {j.title}</h1>
      <p className="text-slate-600">{j.company.name}{j.location && ` · ${j.location}`}</p>
      {err && <ErrorBox error={err} />}
      {list.length === 0 ? (
        <div className="card p-6"><p className="font-medium">You need a resume to apply.</p><Link to="/seeker/profile" className="btn-primary mt-3">Upload a resume</Link></div>
      ) : step === 'form' ? (
        <form className="card space-y-4 p-6" onSubmit={(e) => { e.preventDefault(); setStep('review'); }}>
          <div className="text-sm"><p className="font-semibold">Contact details</p><p>{profile.data?.fullName} · {profile.data?.email}{profile.data?.phone && ` · ${profile.data.phone}`}</p><Link className="text-action" to="/seeker/profile">Edit in profile</Link></div>
          <Field as="select" label="Resume" value={chosen?.id || ''} onChange={(e) => setResumeId(e.target.value)} error={err?.details?.resumeId}>
            {list.map((r) => <option key={r.id} value={r.id}>{r.fileName}{r.isDefault ? ' (default)' : ''}</option>)}
          </Field>
          <Field as="textarea" rows={6} label="Cover letter (optional)" value={cover} onChange={(e) => setCover(e.target.value)} maxLength={5000} error={err?.details?.coverLetter} hint={`${cover.length}/5000`} />
          <button className="btn-primary">Review application</button>
        </form>
      ) : (
        <div className="card space-y-3 p-6">
          <h2 className="font-bold text-navy">Review and submit</h2>
          <p className="text-sm"><b>Resume:</b> {chosen.fileName}</p>
          <p className="whitespace-pre-wrap text-sm"><b>Cover letter:</b> {cover || 'None'}</p>
          <p className="text-xs text-slate-500">Your profile and the selected resume will be shared with {j.company.name}.</p>
          <div className="flex gap-2"><button className="btn-secondary" onClick={() => setStep('form')} disabled={busy}>Back</button><button className="btn-primary" onClick={submit} disabled={busy}>{busy ? 'Submitting…' : 'Submit application'}</button></div>
        </div>
      )}
    </div>
  );
}
