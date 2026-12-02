import { useAuth } from '../context/AuthContext';
import { Navigate, useLocation } from 'react-router-dom';

/**
 * Wraps a route so only authenticated users can access it.
 * Optional `role` prop further restricts by role ('faculty', 'student').
 * Shows a loading spinner while session is being restored from the server
 * to avoid a flash-redirect on page refresh.
 */
export default function ProtectedRoute({ children, role }) {
  const { token, profile, loading } = useAuth();
  const location = useLocation();

  // Still checking session with server — show nothing to avoid flicker
  if (loading) return (
    <div className="loading-screen" aria-live="polite" aria-busy="true">
      <p>Loading…</p>
    </div>
  );

  // Not authenticated → redirect to login, remembering where we were
  if (!token) {
    return <Navigate to="/auth" state={{ from: location }} replace />;
  }

  // Wrong role → redirect to dashboard
  if (role && profile?.role !== role) {
    return <Navigate to="/dashboard" replace />;
  }

  return children;
}
