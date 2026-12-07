import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { ROLE_HOME } from '../lib/format.js';

const link = ({ isActive }) => `rounded px-3 py-2 text-sm font-medium ${isActive ? 'bg-white/15 text-white' : 'text-slate-200 hover:text-white'}`;

export function Header() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const out = async () => { await logout(); nav('/'); };
  return (
    <header className="bg-navy">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <Link to="/" className="text-xl font-bold text-white">Job<span className="text-blue-400">Connect</span></Link>
        <button className="rounded p-2 text-white md:hidden" aria-label="Toggle menu" aria-expanded={open} onClick={() => setOpen(!open)}>☰</button>
        <nav className={`${open ? 'flex' : 'hidden'} absolute left-0 right-0 top-14 z-20 flex-col gap-1 bg-navy p-4 md:static md:flex md:flex-row md:items-center md:p-0`} aria-label="Main" onClick={() => setOpen(false)}>
          <NavLink to="/" end className={link}>Home</NavLink>
          <NavLink to="/jobs" className={link}>Find Jobs</NavLink>
          <NavLink to="/companies" className={link}>Companies</NavLink>
          {user ? (
            <>
              <NavLink to={ROLE_HOME[user.role]} className={link}>Dashboard</NavLink>
              <NavLink to="/notifications" className={link}>Notifications</NavLink>
              <button className="btn-secondary md:ml-2" onClick={out}>Sign out</button>
            </>
          ) : (
            <>
              <NavLink to="/login" className={link}>Sign In</NavLink>
              <Link to="/register?role=EMPLOYER" className="btn-secondary md:ml-1">Post a Job</Link>
              <Link to="/register" className="btn-primary">Sign Up</Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

export default function PublicLayout() {
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-2">Skip to content</a>
      <Header />
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8"><Outlet /></main>
      <footer className="border-t border-slate-200 bg-white py-6 text-center text-sm text-slate-500">
        © {new Date().getFullYear()} JobConnect · All sample companies and people in demo data are fictional.
      </footer>
    </div>
  );
}
