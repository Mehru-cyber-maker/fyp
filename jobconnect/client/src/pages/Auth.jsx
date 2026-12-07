import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Field, useToast } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { ROLE_HOME } from '../lib/format.js';

function Shell({ title, children }) {
  return <div className="mx-auto max-w-md"><div className="card p-6"><h1 className="mb-4 text-2xl font-bold text-navy">{title}</h1>{children}</div></div>;
}
const PwField = ({ error, ...p }) => {
  const [show, setShow] = useState(false);
  return (
    <div>
      <Field label={p.label || 'Password'} type={show ? 'text' : 'password'} error={error} autoComplete={p.autoComplete} value={p.value} onChange={p.onChange} required />
      <label className="mt-1 flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show password</label>
    </div>
  );
};

export default function Auth({ mode }) {
  const { user, login, register } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [sp] = useSearchParams();
  const [form, setForm] = useState({ role: sp.get('role') === 'EMPLOYER' ? 'EMPLOYER' : 'SEEKER', fullName: '', email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const isReg = mode === 'register';
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  if (user) return <Navigate to={ROLE_HOME[user.role]} replace />;

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try {
      const u = isReg ? await register(form) : await login(form.email, form.password);
      nav(loc.state?.from && u.role === 'SEEKER' ? loc.state.from : ROLE_HOME[u.role], { replace: true });
    } catch (err) { setErrors({ ...err.details, _: err.message }); } finally { setBusy(false); }
  };

  return (
    <Shell title={isReg ? 'Create your account' : 'Sign in'}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {errors._ && <div role="alert" className="rounded bg-red-50 p-3 text-sm text-red-800">{errors._}</div>}
        {isReg && (
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="label">I am a</legend>
            {[['SEEKER', 'Job Seeker'], ['EMPLOYER', 'Employer']].map(([v, t]) => (
              <label key={v} className={`cursor-pointer rounded-lg border p-3 text-center text-sm font-semibold ${form.role === v ? 'border-action bg-blue-50 text-action' : 'border-slate-300'}`}>
                <input type="radio" name="role" className="sr-only" checked={form.role === v} onChange={() => setForm({ ...form, role: v })} />{t}
              </label>
            ))}
          </fieldset>
        )}
        {isReg && <Field label={form.role === 'EMPLOYER' ? 'Contact name' : 'Full name'} value={form.fullName} onChange={set('fullName')} error={errors.fullName} autoComplete="name" required />}
        <Field label="Email" type="email" value={form.email} onChange={set('email')} error={errors.email} autoComplete="email" required />
        <PwField value={form.password} onChange={set('password')} error={errors.password} autoComplete={isReg ? 'new-password' : 'current-password'} />
        {isReg && <p className="text-xs text-slate-500">At least 8 characters with a letter and a number.</p>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Please wait…' : isReg ? 'Create account' : 'Sign in'}</button>
      </form>
      <div className="mt-4 space-y-1 text-sm text-slate-600">
        {isReg ? <p>Already registered? <Link className="font-semibold text-action" to="/login">Sign in</Link></p>
          : <><p>New here? <Link className="font-semibold text-action" to="/register">Create an account</Link></p><p><Link className="text-action" to="/forgot-password">Forgot password?</Link></p></>}
      </div>
    </Shell>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState(null);
  const submit = async (e) => {
    e.preventDefault(); setErr(null);
    try { await api('/auth/forgot-password', { method: 'POST', body: { email }, auth: false }); setSent(true); } catch (x) { setErr(x.details?.email || x.message); }
  };
  return (
    <Shell title="Reset your password">
      {sent ? <p className="text-slate-700">If that email is registered, a reset link has been sent. It expires in 1 hour.</p> : (
        <form onSubmit={submit} className="space-y-4"><Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} error={err} required /><button className="btn-primary w-full">Send reset link</button></form>
      )}
      <p className="mt-4 text-sm"><Link className="text-action" to="/login">Back to sign in</Link></p>
    </Shell>
  );
}

export function ResetPassword() {
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState(null);
  const submit = async (e) => {
    e.preventDefault(); setErr(null);
    try { await api('/auth/reset-password', { method: 'POST', body: { token: sp.get('token') || '', newPassword: pw }, auth: false }); toast('Password updated. Please sign in.'); nav('/login'); }
    catch (x) { setErr(x.details?.newPassword || x.details?.token || x.message); }
  };
  return <Shell title="Choose a new password"><form onSubmit={submit} className="space-y-4"><PwField label="New password" value={pw} onChange={(e) => setPw(e.target.value)} error={err} autoComplete="new-password" /><button className="btn-primary w-full">Update password</button></form></Shell>;
}
