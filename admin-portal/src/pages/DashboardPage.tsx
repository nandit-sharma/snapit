import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ClipboardList,
  Clock,
  Wrench,
  CheckCircle2,
  AlertOctagon,
  AlarmClock,
  RefreshCw,
  ArrowUpRight,
  Sparkles,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { apiFetch } from '../services/api';
import { DashboardData } from '../types';
import { ActionButton } from '../components/ui/ActionButton';
import { SeverityBadge, StatusBadge } from '../components/ui/Badges';
import { EmptyState, ErrorState, LoadingState, StatCard } from '../components/ui/StateViews';
import { formatRelativeTime, formatShortDate, severityHex, statusHex, statusLabel } from '../utils/format';

export function DashboardPage() {
  const navigate = useNavigate();
  const [days, setDays] = useState(14);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (rangeDays = days) => {
    setError(null);
    try {
      const res = await apiFetch<DashboardData>(`/admin/portal/dashboard?days=${rangeDays}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading dashboard metrics');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    setLoading(true);
    load(days).catch(() => {});
  }, [days, load]);

  if (loading && !data) return <LoadingState label="Aggregating live campus metrics…" />;
  if (error && !data) return <ErrorState message={error} onRetry={() => load(days)} />;
  if (!data) return null;

  const { summary, trends, severity_breakdown, status_breakdown, department_stats, recent_activities } = data;

  const trendChartData = trends.map((t) => ({
    ...t,
    label: formatShortDate(t.date),
  }));

  const deptChartData = department_stats.map((d) => ({
    name: d.name.length > 16 ? d.name.slice(0, 14) + '…' : d.name,
    fullName: d.name,
    Pending: d.pending,
    'In Progress': d.in_progress,
    Resolved: d.resolved,
    Rejected: d.rejected,
  }));

  const statusPieData = status_breakdown
    .filter((s) => s.count > 0)
    .map((s) => ({
      name: statusLabel(s.status),
      value: s.count,
      color: statusHex(s.status),
    }));

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {[7, 14, 30].map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                days === d
                  ? 'bg-brand-600 text-white border-brand-600 shadow-sm'
                  : 'bg-white dark:bg-surface-darkCard text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-brand-300'
              }`}
            >
              Last {d}d
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          {summary.pending_feedback > 0 && (
            <button
              onClick={() => navigate('/feedback')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-violet-50 text-violet-700 border border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800 hover:brightness-95 transition"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {summary.pending_feedback} AI feedback pending
            </button>
          )}
          <ActionButton
            variant="secondary"
            size="sm"
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            loadingText="Syncing…"
            successText="Synced"
            onClick={() => load(days)}
          >
            Refresh
          </ActionButton>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6 gap-4">
        <StatCard
          label="Total Complaints"
          value={summary.total}
          sublabel={`${summary.geolocated_count} geolocated`}
          icon={<ClipboardList className="w-5 h-5" />}
          accent="blue"
          onClick={() => navigate('/complaints')}
        />
        <StatCard
          label="Pending"
          value={summary.pending}
          sublabel="Submitted, review & assigned"
          icon={<Clock className="w-5 h-5" />}
          accent="amber"
          onClick={() => navigate('/complaints?status=pending')}
        />
        <StatCard
          label="In Progress"
          value={summary.in_progress}
          sublabel="Actively being worked"
          icon={<Wrench className="w-5 h-5" />}
          accent="violet"
          onClick={() => navigate('/complaints?status=in_progress')}
        />
        <StatCard
          label="Resolved"
          value={summary.resolved}
          sublabel={`${summary.resolution_rate_pct}% resolution rate`}
          icon={<CheckCircle2 className="w-5 h-5" />}
          accent="emerald"
          onClick={() => navigate('/complaints?status=resolved')}
        />
        <StatCard
          label="Critical"
          value={summary.critical}
          sublabel={`${summary.critical_open} currently open`}
          icon={<AlertOctagon className="w-5 h-5" />}
          accent="rose"
          onClick={() => navigate('/complaints?severity=critical')}
        />
        <StatCard
          label="Overdue SLA"
          value={summary.overdue}
          sublabel="Exceeding response threshold"
          icon={<AlarmClock className="w-5 h-5" />}
          accent="rose"
          onClick={() => navigate('/complaints?overdue=true')}
        />
      </div>

      {/* Trend & Status Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="portal-card p-5 xl:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Complaint Trends ({days} Days)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Daily submissions vs. resolved issues from live database records
              </p>
            </div>
          </div>
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendChartData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="gradSubmitted" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563eb" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#2563eb" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gradResolved" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#059669" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#059669" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid rgba(148,163,184,0.25)',
                    backgroundColor: 'rgba(15,23,42,0.92)',
                    color: '#fff',
                    fontSize: 12,
                  }}
                />
                <Area type="monotone" dataKey="submitted" name="Submitted" stroke="#2563eb" strokeWidth={2.5} fill="url(#gradSubmitted)" />
                <Area type="monotone" dataKey="resolved" name="Resolved" stroke="#059669" strokeWidth={2.5} fill="url(#gradResolved)" />
                <Area type="monotone" dataKey="critical" name="Critical" stroke="#e11d48" strokeWidth={2} fill="none" strokeDasharray="4 4" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Status Distribution */}
        <div className="portal-card p-5 flex flex-col">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Status Distribution</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
            Current lifecycle breakdown ({summary.total} total)
          </p>
          {statusPieData.length === 0 ? (
            <EmptyState
              title="No complaints yet"
              description="Status breakdown will appear as complaints are submitted."
              className="border-none shadow-none py-10"
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center">
              <div className="h-[190px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={statusPieData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={3}
                    >
                      {statusPieData.map((entry, idx) => (
                        <Cell key={idx} fill={entry.color} stroke="none" />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        borderRadius: 12,
                        border: 'none',
                        backgroundColor: 'rgba(15,23,42,0.92)',
                        color: '#fff',
                        fontSize: 12,
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 w-full mt-2">
                {statusPieData.map((s) => (
                  <div key={s.name} className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 text-slate-600 dark:text-slate-300 truncate">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                      {s.name}
                    </span>
                    <span className="font-bold text-slate-900 dark:text-white tabular-nums">{s.value}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Department-Wise Chart & Severity Mix */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="portal-card p-5 xl:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Department-Wise Workload
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Stacked status counts across all campus maintenance units
              </p>
            </div>
            <button
              onClick={() => navigate('/departments')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 dark:text-sky-400 hover:underline"
            >
              View details <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="h-[290px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={deptChartData} margin={{ top: 8, right: 12, left: -18, bottom: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 10.5, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  interval={0}
                  angle={-15}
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
                <Bar dataKey="Pending" stackId="a" fill="#d97706" radius={[0, 0, 0, 0]} />
                <Bar dataKey="In Progress" stackId="a" fill="#2563eb" />
                <Bar dataKey="Resolved" stackId="a" fill="#059669" />
                <Bar dataKey="Rejected" stackId="a" fill="#e11d48" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Severity Mix */}
        <div className="portal-card p-5">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Severity Mix</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-5">
            Distribution of complaints by assigned priority level
          </p>
          <div className="space-y-4">
            {severity_breakdown.map((item) => {
              const pct = summary.total > 0 ? Math.round((item.count / summary.total) * 100) : 0;
              return (
                <div key={item.severity} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <SeverityBadge severity={item.severity} />
                    <span className="font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                      {item.count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: severityHex(item.severity),
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Recent Activities */}
      <div className="portal-card p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Recent Activity</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Latest complaint submissions and status audit entries
            </p>
          </div>
          <button
            onClick={() => navigate('/complaints')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 dark:text-sky-400 hover:underline"
          >
            All complaints <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {recent_activities.length === 0 ? (
          <EmptyState
            title="No recent activity"
            description="New complaints and status updates will appear here in real time."
            className="border-none shadow-none py-8"
          />
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {recent_activities.slice(0, 10).map((act) => (
              <button
                key={act.id}
                onClick={() => navigate(`/complaints?selected=${act.complaint_id}`)}
                className="w-full py-3.5 px-2 -mx-2 rounded-xl flex items-start justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {act.issue_type}
                    </span>
                    <StatusBadge status={act.new_status} />
                    {act.severity && <SeverityBadge severity={act.severity} />}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                    {act.department_name} · {act.comment || `Updated by ${act.actor_name}`}
                  </p>
                </div>
                <span className="text-[11px] font-medium text-slate-400 shrink-0 whitespace-nowrap mt-0.5">
                  {formatRelativeTime(act.created_at)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
