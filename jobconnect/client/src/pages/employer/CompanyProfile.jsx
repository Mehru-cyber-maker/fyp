import { useEffect, useState } from 'react';
import { ErrorBox, Field, PageTitle, Spinner, useToast } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { useFetch } from '../../lib/hooks.js';

const EMPTY = { name: '', website: '', industry: '', location: '', description: '', logoUrl: '' };

export default function CompanyProfile() {
  const toast = useToast();
  const { data, loading, error, reload } = useFetch(() => api('/employer/company').catch((e) => (e.status === 404 ? { missing: true } : Promise.reject(e))));
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data && !data.missing) setF({ ...EMPTY, ...Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v ?? ''])) }); }, [data]);
  if (loading) return <Spinner />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const exists = !data.missing;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setErrors({});
    const body = { name: f.name, website: f.website, industry: f.industry, location: f.location, description: f.description, logoUrl: f.logoUrl };
    try { await api('/employer/company', { method: exists ? 'PATCH' : 'POST', body }); toast(exists ? 'Company updated' : 'Company created'); reload(); }
    catch (x) { setErrors(x.details || {}); toast(x.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <div><PageTitle title="Company Profile" />
      <form onSubmit={save} className="card max-w-2xl space-y-4 p-6">
        <Field label="Company name" value={f.name} onChange={set('name')} error={errors.name} required />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Industry" value={f.industry} onChange={set('industry')} error={errors.industry} />
          <Field label="Location" value={f.location} onChange={set('location')} error={errors.location} />
          <Field label="Website" type="url" placeholder="https://" value={f.website} onChange={set('website')} error={errors.website} />
          <Field label="Logo URL" type="url" placeholder="https://" value={f.logoUrl} onChange={set('logoUrl')} error={errors.logoUrl} hint="Link to a hosted image (file upload is not implemented)." />
        </div>
        <Field as="textarea" rows={5} label="About the company" value={f.description} onChange={set('description')} error={errors.description} maxLength={4000} />
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : exists ? 'Save changes' : 'Create company'}</button>
      </form>
    </div>
  );
}
