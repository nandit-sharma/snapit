import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react';
import { AuthUser } from '../types';
import { isSupabaseConfigured, supabase } from '../services/supabase';
import { apiFetch } from '../services/api';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const verifyAdminSession = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session?.access_token) {
        setUser(null);
        return;
      }
      const profile = await apiFetch<AuthUser>('/auth/me');
      if (profile.role !== 'admin') {
        await supabase.auth.signOut();
        setUser(null);
        setError('Access denied. This portal is restricted to verified administrators.');
        return;
      }
      setUser(profile);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    verifyAdminSession();
    if (!isSupabaseConfigured) return;
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        setUser(null);
      } else if (event === 'TOKEN_REFRESHED') {
        verifyAdminSession();
      }
    });
    return () => {
      sub.subscription.unsubscribe();
    };
  }, [verifyAdminSession]);

  const signIn = useCallback(async (email: string, password: string) => {
    setError(null);
    if (!isSupabaseConfigured) {
      const msg = 'Supabase environment variables are missing in admin-portal/.env.';
      setError(msg);
      throw new Error(msg);
    }
    const { data, error: signErr } = await supabase.auth.signInWithPassword({ email, password });
    if (signErr) {
      setError(signErr.message);
      throw new Error(signErr.message);
    }
    if (!data.session?.access_token) {
      throw new Error('Authentication did not return a valid session token.');
    }
    const profile = await apiFetch<AuthUser>('/auth/me');
    if (profile.role !== 'admin') {
      await supabase.auth.signOut();
      const msg = 'This account does not have administrator privileges.';
      setError(msg);
      throw new Error(msg);
    }
    setUser(profile);
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setUser(null);
    setError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        error,
        signIn,
        signOut,
        clearError: () => setError(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
