import { NavLink, Outlet } from 'react-router-dom';
import { Header } from './PublicLayout.jsx';
import { useAuth } from '../lib/auth.jsx';

const MENUS = {
  SEEKER: [['/seeker', 'Dashboard', true], ['/seeker/profile', 'Profile & Resume'], ['/seeker/applications', 'My Applications'], ['/seeker/saved', 'Saved Jobs'], ['/notifications', 'Notifications']],
  EMPLOYER: [['/employer', 'Dashboard', true], ['/employer/company', 'Company Profile'], ['/employer/jobs/new', 'Post a Job'], ['/employer/jobs', 'Manage Jobs'], ['/notifications', 'Notifications']],
  ADMIN: [['/admin', 'Dashboard', true], ['/admin/users', 'Users'], ['/admin/jobs', 'Job Moderation'], ['/admin/reports', 'Reports'], ['/admin/categories', 'Categories'], ['/admin/audit', 'Audit Log'], ['/notifications', 'Notifications']],
};

export default function DashboardLayout() {
  const { user } = useAuth();
  return (
    <div className="min-h-screen">
      <Header />
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 md:flex-row">
        <aside className="md:w-56 md:shrink-0">
          <nav aria-label="Dashboard" className="card flex flex-row flex-wrap gap-1 p-2 md:flex-col">
            {MENUS[user.role].map(([to, text, end]) => (
              <NavLink key={to} to={to} end={end} className={({ isActive }) => `rounded-lg px-3 py-2 text-sm font-medium ${isActive ? 'bg-blue-50 text-action' : 'text-slate-700 hover:bg-slate-50'}`}>{text}</NavLink>
            ))}
          </nav>
        </aside>
        <main className="min-w-0 flex-1"><Outlet /></main>
      </div>
    </div>
  );
}
