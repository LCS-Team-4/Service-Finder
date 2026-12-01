
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuthContext } from './context/AuthContext';
import Login from './pages/Login';
import Signup from './pages/Signup';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import Home from './pages/Home';
import AdminSignIn from './pages/AdminSignIn';
import AdminDashboard from './pages/AdminDashboard';

function ProtectedMap() {
  const { me, loading } = useAuthContext();

  if (loading) {
    return (
      <main className="guide-shell">
        <div style={{ padding: 40, textAlign: 'center' }}>
          Verifying your account…
        </div>
      </main>
    );
  }

  return me ? <Home /> : <Navigate to="/login" replace />;
}

function ProtectedAdmin() {
  const { me, loading } = useAuthContext();

  if (loading) {
    return (
      <main className="guide-shell">
        <div style={{ padding: 40, textAlign: 'center' }}>
          Verifying admin access…
        </div>
      </main>
    );
  }

  if (!me || me.role !== 'admin') {
    return <Navigate to="/admin" replace />;
  }

  return <AdminDashboard />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/dashboard" element={<ProtectedMap />} />

          {/* Admin — not linked from any public page */}
          <Route path="/admin" element={<AdminSignIn />} />
          <Route path="/admin/dashboard" element={<ProtectedAdmin />} />

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
