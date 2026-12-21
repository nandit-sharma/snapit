import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, RefreshCw, Users, Shield, UserCheck, UserX, AlertTriangle } from 'lucide-react';
import { apiFetch } from '../services/api';
import { Complaint, PortalUser } from '../types';
import { ActionButton } from '../components/ui/ActionButton';
import { SeverityBadge, StatusBadge } from '../components/ui/Badges';
import { Modal } from '../components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews';
import { useToast } from '../context/ToastContext';
import { formatDateTime } from '../utils/format';

export function UsersPage() {
  const toast = useToast();
  const navigate = useNavigate();

  const [users, setUsers] = useState<PortalUser[]>([]);
  const [statusColAvailable, setStatusColAvailable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const [selectedUser, setSelectedUser] = useState<PortalUser | null>(null);
  const [userComplaints, setUserComplaints] = useState<Complaint[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (roleFilter !== 'all') params.set('role', roleFilter);
    if (statusFilter !== 'all') params.set('status', statusFilter);

    try {
      const res = await apiFetch<{ users: PortalUser[]; status_column_available: boolean }>(
        `/admin/portal/users?${params.toString()}`
      );
      setUsers(res.users);
      setStatusColAvailable(res.status_column_available);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading users');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [search, roleFilter, statusFilter]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      load().catch(() => {});
    }, 180);
    return () => window.clearTimeout(t);
  }, [load]);

  const openUserHistory = async (u: PortalUser) => {
    setSelectedUser(u);
    setHistoryLoading(true);
    try {
      const res = await apiFetch<{ user: PortalUser; complaints: Complaint[] }>(
        `/admin/portal/users/${u.id}`
      );
      setUserComplaints(res.complaints);
    } catch (err) {
      toast.error('Failed loading history', err instanceof Error ? err.message : undefined);
    } finally {
      setHistoryLoading(false);
    }
  };

  const toggleStatus = async (u: PortalUser) => {
    try {
      await apiFetch(`/admin/portal/users/${u.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !u.is_active }),
      });
      toast.success('Account status updated', `${u.name} is now ${!u.is_active ? 'active' : 'suspended'}`);
      await load();
    } catch (err) {
      toast.error('Could not update account status', err instanceof Error ? err.message : undefined);
      throw err;
    }
  };

  return (
    <div className="space-y-5">
      {!statusColAvailable && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Run <code>backend/migrations/001_admin_portal_schema.sql</code> to persist account active/suspended toggles
            (<code>users.is_active</code>).
          </span>
        </div>
      )}

      <div className="portal-card p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search users by name, email, or role…"
            className="portal-input pl-10"
          />
        </div>
        <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="portal-select">
          <option value="all">All Roles</option>
          <option value="student">Student</option>
          <option value="staff">Staff</option>
          <option value="admin">Admin</option>
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="portal-select">
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Suspended</option>
        </select>
        <ActionButton
          variant="secondary"
          size="sm"
          icon={<RefreshCw className="w-3.5 h-3.5" />}
          loadingText="Syncing…"
          onClick={load}
        >
          Refresh
        </ActionButton>
      </div>

      {loading && users.length === 0 ? (
        <LoadingState label="Loading registered users…" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : users.length === 0 ? (
        <EmptyState
          icon={<Users className="w-6 h-6" />}
          title="No matching users"
          description="Try broadening your search or filter selections."
        />
      ) : (
        <div className="portal-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3.5 px-4">User</th>
                  <th className="py-3.5 px-4">Role</th>
                  <th className="py-3.5 px-4">Account Status</th>
                  <th className="py-3.5 px-4">Complaints</th>
                  <th className="py-3.5 px-4">Open / Resolved</th>
                  <th className="py-3.5 px-4">Joined</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-brand-100 dark:bg-brand-900/50 text-brand-700 dark:text-sky-300 flex items-center justify-center font-bold text-xs shrink-0">
                          {u.name.charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 dark:text-white truncate">{u.name}</p>
                          <p className="text-xs text-slate-500 truncate">{u.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold capitalize ${
                          u.role === 'admin'
                            ? 'bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300'
                            : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {u.role === 'admin' && <Shield className="w-3 h-3" />}
                        {u.role}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                          u.is_active
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                        }`}
                      >
                        {u.is_active ? <UserCheck className="w-3 h-3" /> : <UserX className="w-3 h-3" />}
                        {u.is_active ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 font-bold tabular-nums">{u.total_complaints}</td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                      {u.open_complaints} open · {u.resolved_complaints} resolved
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-500 whitespace-nowrap">
                      {formatDateTime(u.created_at)}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <ActionButton
                          size="sm"
                          variant="secondary"
                          burstOnClick={false}
                          onClick={() => openUserHistory(u)}
                        >
                          History
                        </ActionButton>
                        {statusColAvailable && u.role !== 'admin' && (
                          <ActionButton
                            size="sm"
                            variant={u.is_active ? 'danger' : 'success'}
                            loadingText="Saving…"
                            onClick={() => toggleStatus(u)}
                          >
                            {u.is_active ? 'Suspend' : 'Activate'}
                          </ActionButton>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={Boolean(selectedUser)}
        onClose={() => setSelectedUser(null)}
        size="xl"
        title={selectedUser?.name || 'User History'}
        subtitle={selectedUser ? `${selectedUser.email} · ${selectedUser.role}` : ''}
      >
        {historyLoading ? (
          <LoadingState label="Loading complaint history…" />
        ) : userComplaints.length === 0 ? (
          <EmptyState
            title="No complaints submitted"
            description="This user has not submitted any campus complaints yet."
            className="border-none shadow-none py-8"
          />
        ) : (
          <div className="space-y-2.5">
            {userComplaints.map((c) => (
              <div
                key={c.id}
                onClick={() => {
                  setSelectedUser(null);
                  navigate(`/complaints?selected=${c.id}`);
                }}
                className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-brand-300 dark:hover:border-brand-700 cursor-pointer transition"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{c.issue_type}</p>
                  <p className="text-xs text-slate-500">
                    {c.department_name} · {formatDateTime(c.created_at)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <SeverityBadge severity={c.severity} />
                  <StatusBadge status={c.status} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
