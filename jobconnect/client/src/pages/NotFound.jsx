import { Link } from 'react-router-dom';
export default function NotFound() {
  return <div className="py-16 text-center"><h1 className="text-3xl font-bold text-navy">Page not found</h1><p className="mt-2 text-slate-600">The page you are looking for does not exist.</p><Link to="/jobs" className="btn-primary mt-6">Find Jobs</Link></div>;
}
