import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

export default function JobSearchBar({ initial = {} }) {
  const nav = useNavigate();
  const [q, setQ] = useState(initial.q || '');
  const [location, setLocation] = useState(initial.location || '');
  const submit = (e) => {
    e.preventDefault();
    const p = new URLSearchParams();
    if (q.trim()) p.set('q', q.trim());
    if (location.trim()) p.set('location', location.trim());
    nav(`/jobs?${p}`);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-xl bg-white p-3 shadow sm:flex-row" role="search">
      <input className="input" aria-label="Keyword" placeholder="Job title, skill or company" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} />
      <input className="input" aria-label="Location" placeholder="City or region" value={location} onChange={(e) => setLocation(e.target.value)} maxLength={100} />
      <button className="btn-primary whitespace-nowrap">Search Jobs</button>
    </form>
  );
}
