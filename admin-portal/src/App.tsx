import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { AppShell } from './components/AppShell';
import { LoadingState } from './components/ui/StateViews';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { ComplaintsPage } from './pages/ComplaintsPage';
import { CampusMapPage } from './pages/CampusMapPage';
import { LocationsPage } from './pages/LocationsPage';
import { DepartmentsPage } from './pages/DepartmentsPage';
import { FeedbackPage } from './pages/FeedbackPage';
import { AIAnalyticsPage } from './pages/AIAnalyticsPage';
import { UsersPage } from './pages/UsersPage';
import { ReportsPage } from './pages/ReportsPage';
import { NotificationsSettingsPage } from './pages/NotificationsSettingsPage';

function ProtectedApp() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface-light dark:bg-surface-dark">
        <LoadingState label="Verifying administrator session…" />
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/complaints" element={<ComplaintsPage />} />
        <Route path="/map" element={<CampusMapPage />} />
        <Route path="/locations" element={<LocationsPage />} />
        <Route path="/departments" element={<DepartmentsPage />} />
        <Route path="/feedback" element={<FeedbackPage />} />
        <Route path="/ai-analytics" element={<AIAnalyticsPage />} />
        <Route path="/users" element={<UsersPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/notifications" element={<NotificationsSettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <ProtectedApp />
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
