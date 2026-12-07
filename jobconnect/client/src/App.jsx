import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Spinner } from './components/ui.jsx';
import DashboardLayout from './layouts/DashboardLayout.jsx';
import PublicLayout from './layouts/PublicLayout.jsx';
import { useAuth } from './lib/auth.jsx';
import { ROLE_HOME } from './lib/format.js';
import Auth, { ForgotPassword, ResetPassword } from './pages/Auth.jsx';
import { CompanyDetail, Companies } from './pages/Companies.jsx';
import Home from './pages/Home.jsx';
import JobDetail from './pages/JobDetail.jsx';
import Jobs from './pages/Jobs.jsx';
import Notifications from './pages/Notifications.jsx';
import NotFound from './pages/NotFound.jsx';
import Apply from './pages/seeker/Apply.jsx';
import MyApplications from './pages/seeker/MyApplications.jsx';
import Profile from './pages/seeker/Profile.jsx';
import SavedJobs from './pages/seeker/SavedJobs.jsx';
import SeekerDashboard from './pages/seeker/Dashboard.jsx';
import Applicants from './pages/employer/Applicants.jsx';
import CompanyProfile from './pages/employer/CompanyProfile.jsx';
import EmployerDashboard from './pages/employer/Dashboard.jsx';
import JobForm from './pages/employer/JobForm.jsx';
import ManageJobs from './pages/employer/ManageJobs.jsx';
import AdminDashboard from './pages/admin/Dashboard.jsx';
import AdminUsers from './pages/admin/Users.jsx';
import JobModeration from './pages/admin/JobModeration.jsx';
import Reports from './pages/admin/Reports.jsx';
import Categories from './pages/admin/Categories.jsx';
import AuditLogs from './pages/admin/AuditLogs.jsx';

// Route guards only improve navigation; the API enforces the real permissions.
function Guard({ roles, children }) {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <Spinner />;
  if (!user) return <Navigate to="/login" state={{ from: loc.pathname + loc.search }} replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to={ROLE_HOME[user.role]} replace />;
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route index element={<Home />} />
        <Route path="jobs" element={<Jobs />} />
        <Route path="jobs/:jobId" element={<JobDetail />} />
        <Route path="jobs/:jobId/apply" element={<Guard roles={['SEEKER']}><Apply /></Guard>} />
        <Route path="companies" element={<Companies />} />
        <Route path="companies/:companyId" element={<CompanyDetail />} />
        <Route path="login" element={<Auth mode="login" />} />
        <Route path="register" element={<Auth mode="register" />} />
        <Route path="forgot-password" element={<ForgotPassword />} />
        <Route path="reset-password" element={<ResetPassword />} />
        <Route path="*" element={<NotFound />} />
      </Route>

      <Route element={<Guard roles={['SEEKER']}><DashboardLayout /></Guard>}>
        <Route path="seeker" element={<SeekerDashboard />} />
        <Route path="seeker/profile" element={<Profile />} />
        <Route path="seeker/applications" element={<MyApplications />} />
        <Route path="seeker/saved" element={<SavedJobs />} />
      </Route>
      <Route element={<Guard roles={['EMPLOYER']}><DashboardLayout /></Guard>}>
        <Route path="employer" element={<EmployerDashboard />} />
        <Route path="employer/company" element={<CompanyProfile />} />
        <Route path="employer/jobs" element={<ManageJobs />} />
        <Route path="employer/jobs/new" element={<JobForm />} />
        <Route path="employer/jobs/:jobId/edit" element={<JobForm />} />
        <Route path="employer/jobs/:jobId/applicants" element={<Applicants />} />
      </Route>
      <Route element={<Guard roles={['ADMIN']}><DashboardLayout /></Guard>}>
        <Route path="admin" element={<AdminDashboard />} />
        <Route path="admin/users" element={<AdminUsers />} />
        <Route path="admin/jobs" element={<JobModeration />} />
        <Route path="admin/reports" element={<Reports />} />
        <Route path="admin/categories" element={<Categories />} />
        <Route path="admin/audit" element={<AuditLogs />} />
      </Route>
      <Route element={<Guard><DashboardLayout /></Guard>}>
        <Route path="notifications" element={<Notifications />} />
      </Route>
    </Routes>
  );
}
