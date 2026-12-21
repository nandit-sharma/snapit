import { FormEvent, useState } from 'react';
import { ShieldCheck, Lock, Mail, Sun, Moon, AlertCircle, Activity, MapPin, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { ActionButton } from '../components/ui/ActionButton';
import { isSupabaseConfigured } from '../services/supabase';

export function LoginPage() {
  const { signIn, error, clearError } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    clearError();
    setLocalError(null);
    if (!email.trim() || !password) {
      setLocalError('Please enter both your administrator email and password.');
      throw new Error('Missing credentials');
    }
    setSubmitting(true);
    try {
      await signIn(email.trim(), password);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign in failed';
      setLocalError(msg);
      throw err;
    } finally {
      setSubmitting(false);
    }
  };

  const displayError = localError || error;

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-surface-light dark:bg-surface-dark relative overflow-hidden">
      {/* Subtle top-right theme toggle */}
      <button
        onClick={toggleTheme}
        className="absolute top-5 right-5 z-20 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md text-slate-700 dark:text-slate-200 hover:scale-105 transition-transform"
        aria-label="Toggle theme"
      >
        {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
      </button>

      {/* Left visual panel */}
      <div className="hidden lg:flex flex-col justify-between p-12 bg-gradient-to-br from-slate-950 via-brand-900 to-slate-900 text-white relative overflow-hidden">
        <div className="absolute -top-32 -left-32 w-96 h-96 rounded-full bg-brand-500/20 blur-3xl" />
        <div className="absolute -bottom-32 -right-24 w-[28rem] h-[28rem] rounded-full bg-sky-500/20 blur-3xl" />
        <div
          className="absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,0.6) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.6) 1px, transparent 1px)',
            backgroundSize: '42px 42px',
          }}
        />

        <div className="relative z-10 flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-brand-500 to-sky-400 flex items-center justify-center shadow-glow">
            <ShieldCheck className="w-6 h-6 text-white" />
          </div>
          <div>
            <p className="text-lg font-bold font-display leading-none">SnapIT Admin Portal</p>
            <p className="text-xs text-sky-200/80 mt-1">Campus Operations &amp; Analytics</p>
          </div>
        </div>

        <div className="relative z-10 space-y-6 max-w-md">
          <h2 className="text-4xl font-bold leading-[1.12] font-display">
            Operational clarity for every campus issue.
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Monitor live complaint streams, verify AI routing decisions, visualize geospatial
            hotspots, manage rooms and QR codes, and export SLA reports from a single unified
            command center.
          </p>

          <div className="grid gap-3 pt-2">
            {[
              { icon: Activity, text: 'Real-time FastAPI & Supabase synchronization' },
              { icon: MapPin, text: 'Interactive campus map, blocks & QR codes' },
              { icon: Sparkles, text: 'Verified Human-in-the-Loop AI analytics' },
            ].map(({ icon: Icon, text }) => (
              <div
                key={text}
                className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-sm"
              >
                <div className="w-8 h-8 rounded-xl bg-sky-500/20 text-sky-300 flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4" />
                </div>
                <span className="text-sm text-slate-200">{text}</span>
              </div>
            ))}
          </div>
        </div>

        <p className="relative z-10 text-xs text-slate-400">
          Authorized campus administrators only · Role-verified via FastAPI backend
        </p>
      </div>

      {/* Right login form */}
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md space-y-7">
          <div className="lg:hidden flex items-center gap-3 justify-center">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-brand-700 to-sky-500 flex items-center justify-center shadow-glow">
              <ShieldCheck className="w-5 h-5 text-white" />
            </div>
            <div>
              <p className="text-base font-bold font-display text-slate-900 dark:text-white leading-none">
                SnapIT Admin
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Campus Operations</p>
            </div>
          </div>

          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white font-display">
              Administrator Sign In
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Use your existing SnapIT administrator account to access Campus Operations.
            </p>
          </div>

          {!isSupabaseConfigured && (
            <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 p-4 text-xs text-amber-800 dark:text-amber-200">
              Configure <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in{' '}
              <code>admin-portal/.env</code> before signing in.
            </div>
          )}

          {displayError && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/60 p-3.5 text-sm text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{displayError}</span>
            </div>
          )}

          <form onSubmit={(e) => { e.preventDefault(); }} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Email address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@campus.edu"
                  className="portal-input pl-10"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="portal-input pl-10"
                />
              </div>
            </div>

            <ActionButton
              type="submit"
              fullWidth
              size="lg"
              loading={submitting}
              loadingText="Verifying admin access…"
              successText="Access granted!"
              onClick={() => handleSubmit()}
            >
              Sign in to Admin Portal
            </ActionButton>
          </form>

          <p className="text-center text-xs text-slate-400 dark:text-slate-500">
            Student and unauthorized accounts are blocked server-side by FastAPI authorization.
          </p>
        </div>
      </div>
    </div>
  );
}
