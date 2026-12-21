import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Briefcase,
  Plus,
  Pencil,
  RefreshCw,
  Clock,
  AlertTriangle,
  CheckCircle2,
  ArrowUpRight,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { apiFetch } from '../services/api';
import { DepartmentStats } from '../types';
import { ActionButton } from '../components/ui/ActionButton';
import { Modal } from '../components/ui/Modal';
import { ErrorState, LoadingState, StatCard } from '../components/ui/StateViews';
import { useToast } from '../context/ToastContext';
import { formatHours } from '../utils/format';

export function DepartmentsPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const [departments, setDepartments] = useState<DepartmentStats[]>([]);
  const [slaColAvailable, setSlaColAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<DepartmentStats | null>(null);
  const [form, setForm] = useState({ name: '', description: '', sla_hours: '' });

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<{ departments: DepartmentStats[]; sla_column_available: boolean }>(
        '/admin/portal/departments'
      );
      setDepartments(res.departments);
      setSlaColAvailable(res.sla_column_available);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading departments');
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm({ name: '', description: '', sla_hours: '' });
    setModalOpen(true);
  };

  const openEdit = (d: DepartmentStats) => {
    setEditing(d);
    setForm({
      name: d.name,
      description: d.description || '',
      sla_hours: d.sla_hours != null ? String(d.sla_hours) : '',
    });
    setModalOpen(true);
  };

  const saveDepartment = async () => {
    if (!form.name.trim()) {
      toast.warning('Department name is required');
      throw new Error('Missing name');
    }
    const payload: Record<string, unknown> = {
      name: form.name.trim(),
      description: form.description.trim(),
    };
    if (form.sla_hours) payload.sla_hours = Number(form.sla_hours);

    if (editing) {
      await apiFetch(`/admin/portal/departments/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      toast.success('Department updated');
    } else {
      const res = await apiFetch<{ notice?: string }>('/admin/portal/departments', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (res.notice) toast.info('Saved with notice', res.notice);
      else toast.success('Department created');
    }
    setModalOpen(false);
    await load();
  };

  if (loading && departments.length === 0) return <LoadingState label="Analyzing department performance…" />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  const totalActive = departments.reduce((sum, d) => sum + d.active_workload, 0);
  const totalOverdue = departments.reduce((sum, d) => sum + d.overdue, 0);
  const avgResRate = departments.length
    ? Math.round(departments.reduce((sum, d) => sum + d.resolution_rate_pct, 0) / departments.length)
    : 0;

  const chartData = departments.map((d) => ({
    name: d.name.length > 15 ? d.name.slice(0, 13) + '…' : d.name,
    Active: d.active_workload,
    Resolved: d.resolved,
    Overdue: d.overdue,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {departments.length} campus departments · Live workload &amp; SLA metrics
        </p>
        <div className="flex items-center gap-2">
          <ActionButton
            variant="secondary"
            size="sm"
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            loadingText="Refreshing…"
            onClick={load}
          >
            Refresh
          </ActionButton>
          <ActionButton size="sm" icon={<Plus className="w-4 h-4" />} burstOnClick={false} onClick={openCreate}>
            Add Department
          </ActionButton>
        </div>
      </div>

      {/* Top KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Departments"
          value={departments.length}
          icon={<Briefcase className="w-5 h-5" />}
          accent="blue"
        />
        <StatCard
          label="Active Workload"
          value={totalActive}
          sublabel="Pending + In Progress"
          icon={<Clock className="w-5 h-5" />}
          accent="amber"
        />
        <StatCard
          label="Overdue Tickets"
          value={totalOverdue}
          sublabel="Past SLA target"
          icon={<AlertTriangle className="w-5 h-5" />}
          accent="rose"
        />
        <StatCard
          label="Avg Resolution Rate"
          value={`${avgResRate}%`}
          sublabel="Across all departments"
          icon={<CheckCircle2 className="w-5 h-5" />}
          accent="emerald"
        />
      </div>

      {/* Workload Chart */}
      <div className="portal-card p-5">
        <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1">
          Workload vs Resolution Comparison
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
          Active backlog, resolved complaints, and overdue SLA counts by department
        </p>
        <div className="h-[290px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 8, right: 12, left: -18, bottom: 16 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
                interval={0}
                angle={-12}
                textAnchor="end"
              />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
              <Tooltip
                contentStyle={{
                  borderRadius: 12,
                  border: 'none',
                  backgroundColor: 'rgba(15,23,42,0.92)',
                  color: '#fff',
                  fontSize: 12,
                }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="Active" fill="#2563eb" radius={[6, 6, 0, 0]} />
              <Bar dataKey="Resolved" fill="#059669" radius={[6, 6, 0, 0]} />
              <Bar dataKey="Overdue" fill="#e11d48" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Department Performance Table */}
      <div className="portal-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3.5 px-4">Department</th>
                <th className="py-3.5 px-4">Total</th>
                <th className="py-3.5 px-4">Active</th>
                <th className="py-3.5 px-4">Resolved</th>
                <th className="py-3.5 px-4">Overdue</th>
                <th className="py-3.5 px-4">Resolution Rate</th>
                <th className="py-3.5 px-4">Avg Resolution</th>
                <th className="py-3.5 px-4">AI Routing Acc</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {departments.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                  <td className="py-3.5 px-4 min-w-[200px]">
                    <p className="font-semibold text-slate-900 dark:text-white">{d.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">{d.description}</p>
                  </td>
                  <td className="py-3.5 px-4 font-bold tabular-nums">{d.total_complaints}</td>
                  <td className="py-3.5 px-4 tabular-nums text-blue-600 dark:text-sky-400 font-semibold">
                    {d.active_workload}
                  </td>
                  <td className="py-3.5 px-4 tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">
                    {d.resolved}
                  </td>
                  <td className="py-3.5 px-4 tabular-nums">
                    {d.overdue > 0 ? (
                      <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-rose-50 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
                        {d.overdue}
                      </span>
                    ) : (
                      <span className="text-slate-400">0</span>
                    )}
                  </td>
                  <td className="py-3.5 px-4 min-w-[140px]">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{ width: `${d.resolution_rate_pct}%` }}
                        />
                      </div>
                      <span className="text-xs font-semibold tabular-nums w-10 text-right">
                        {d.resolution_rate_pct}%
                      </span>
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {formatHours(d.avg_resolution_hours)}
                  </td>
                  <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                    {d.ai_routing_accuracy_pct != null ? (
                      <span className="font-semibold text-violet-700 dark:text-violet-300">
                        {d.ai_routing_accuracy_pct}% ({d.ai_routing_sample})
                      </span>
                    ) : (
                      <span className="text-slate-400 italic">No verified data</span>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        onClick={() => navigate(`/complaints?department=${d.id}`)}
                        title="View complaints"
                        className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-brand-600 dark:text-sky-400 hover:bg-brand-50 dark:hover:bg-slate-800"
                      >
                        <ArrowUpRight className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => openEdit(d)}
                        title="Edit department"
                        className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Department' : 'Create Department'}
        subtitle="Update department details and optional SLA response override"
      >
        <div className="space-y-4">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Department Name *</label>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g., HVAC & Cooling"
              className="portal-input"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Description</label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Responsibilities & issue categories handled"
              className="portal-input"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Custom SLA Hours (optional)
            </label>
            <input
              type="number"
              min={1}
              max={720}
              value={form.sla_hours}
              onChange={(e) => setForm({ ...form, sla_hours: e.target.value })}
              placeholder={slaColAvailable ? 'Leave blank for global SLA' : 'Requires migration 001'}
              className="portal-input"
            />
          </div>
          <div className="flex justify-end gap-2">
            <ActionButton variant="secondary" burstOnClick={false} onClick={() => setModalOpen(false)}>
              Cancel
            </ActionButton>
            <ActionButton loadingText="Saving…" successText="Saved!" onClick={saveDepartment}>
              {editing ? 'Save Changes' : 'Create Department'}
            </ActionButton>
          </div>
        </div>
      </Modal>
    </div>
  );
}
