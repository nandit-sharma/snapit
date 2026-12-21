import { useCallback, useEffect, useState } from 'react';
import {
  Sparkles,
  Target,
  Route,
  Gauge,
  Timer,
  Star,
  CheckCheck,
  RefreshCw,
  Info,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  LineChart,
  Line,
  Cell,
} from 'recharts';
import { apiFetch } from '../services/api';
import { AIAnalyticsData, AccuracyMetric } from '../types';
import { ActionButton } from '../components/ui/ActionButton';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews';
import { formatMs } from '../utils/format';

function AccuracyCard({
  label,
  metric,
  icon,
}: {
  label: string;
  metric: AccuracyMetric;
  icon: React.ReactNode;
}) {
  const statusPill =
    metric.status === 'insufficient_data'
      ? { text: 'Insufficient data', cls: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' }
      : metric.status === 'low_sample'
      ? { text: `Low sample (n=${metric.total})`, cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' }
      : { text: `Verified (n=${metric.total})`, cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' };

  return (
    <div className="portal-card p-5 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {label}
        </p>
        <div className="w-9 h-9 rounded-xl bg-violet-50 dark:bg-violet-950/60 text-violet-600 dark:text-violet-300 flex items-center justify-center shrink-0">
          {icon}
        </div>
      </div>
      <p className="text-3xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
        {metric.percentage !== null ? `${metric.percentage}%` : '—'}
      </p>
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-500 dark:text-slate-400">
          {metric.correct} / {metric.total} correct
        </span>
        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${statusPill.cls}`}>
          {statusPill.text}
        </span>
      </div>
      <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
        <div
          className="h-full rounded-full bg-gradient-to-r from-violet-600 to-sky-500 transition-all duration-500"
          style={{ width: `${metric.percentage ?? 0}%` }}
        />
      </div>
    </div>
  );
}

export function AIAnalyticsPage() {
  const [data, setData] = useState<AIAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<AIAnalyticsData>('/admin/portal/analytics/ai');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading AI analytics');
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  if (loading && !data) return <LoadingState label="Computing verified AI performance metrics…" />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  const starData = [1, 2, 3, 4, 5].map((star) => ({
    star: `${star}★`,
    count: data.student_satisfaction.star_distribution[String(star)] || 0,
  }));

  const ratingDistData = Object.entries(data.rating_distribution_all).map(([k, v]) => ({
    label: k.replace('_', ' '),
    count: v,
    color:
      k === 'correct'
        ? '#059669'
        : k === 'partially_correct'
        ? '#d97706'
        : k === 'incorrect'
        ? '#e11d48'
        : '#94a3b8',
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2 text-xs text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/50 border border-violet-200 dark:border-violet-800 px-3 py-1.5 rounded-xl font-medium">
          <Info className="w-3.5 h-3.5" />
          Accuracy metrics are strictly computed from admin-verified complaint feedback (min confident n = {data.min_confident_sample_size}).
        </div>
        <ActionButton
          variant="secondary"
          size="sm"
          icon={<RefreshCw className="w-3.5 h-3.5" />}
          loadingText="Recomputing…"
          onClick={load}
        >
          Refresh
        </ActionButton>
      </div>

      {/* Primary Accuracy KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <AccuracyCard
          label="Classification Accuracy"
          metric={data.classification_accuracy}
          icon={<Target className="w-5 h-5" />}
        />
        <AccuracyCard
          label="Department Routing Accuracy"
          metric={data.department_routing_accuracy}
          icon={<Route className="w-5 h-5" />}
        />
        <AccuracyCard
          label="Severity Accuracy"
          metric={data.severity_accuracy}
          icon={<Gauge className="w-5 h-5" />}
        />
      </div>

      {/* Secondary KPIs: Inference, Verified Feedback, Satisfaction */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="portal-card p-5 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Inference Latency</p>
            <Timer className="w-5 h-5 text-sky-500" />
          </div>
          <p className="text-3xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
            {formatMs(data.inference_time.avg_ms)}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Median: {formatMs(data.inference_time.median_ms)} · Min: {formatMs(data.inference_time.min_ms)} · Max:{' '}
            {formatMs(data.inference_time.max_ms)} ({data.inference_time.sample_count} samples)
          </p>
        </div>

        <div className="portal-card p-5 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Verified Feedback</p>
            <CheckCheck className="w-5 h-5 text-emerald-500" />
          </div>
          <p className="text-3xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
            {data.ai_feedback_counts.verified}
            <span className="text-base font-medium text-slate-400"> / {data.ai_feedback_counts.total}</span>
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {data.ai_feedback_counts.pending} pending · {data.ai_feedback_counts.rejected} rejected ·{' '}
            {data.ai_feedback_counts.with_student_corrections} student edits
          </p>
        </div>

        <div className="portal-card p-5 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Student Satisfaction</p>
            <Star className="w-5 h-5 text-amber-500" />
          </div>
          <p className="text-3xl font-bold font-display tabular-nums text-slate-900 dark:text-white">
            {data.student_satisfaction.avg_rating != null
              ? `${data.student_satisfaction.avg_rating} / 5`
              : '—'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {data.student_satisfaction.response_count} rating(s) ·{' '}
            {data.student_satisfaction.issue_resolved_pct != null
              ? `${data.student_satisfaction.issue_resolved_pct}% confirmed resolved`
              : 'No confirmations yet'}
          </p>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Feedback Rating Distribution */}
        <div className="portal-card p-5">
          <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1">
            AI Feedback Rating Distribution
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            All complaint feedback ratings submitted by students
          </p>
          <div className="h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={ratingDistData}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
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
                <Bar dataKey="count" radius={[8, 8, 0, 0]}>
                  {ratingDistData.map((entry, idx) => (
                    <Cell key={idx} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Satisfaction Stars */}
        <div className="portal-card p-5">
          <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1">
            Resolution Satisfaction Stars
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Post-resolution ratings distribution (1–5 stars)
          </p>
          <div className="h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={starData}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="star" tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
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
                <Bar dataKey="count" fill="#f59e0b" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Inference Latency Timeline + Department Routing Accuracy */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <div className="portal-card p-5">
          <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1">
            Inference Time Trend (ms)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Measured vision &amp; routing pipeline latency per analyzed complaint
          </p>
          {data.inference_series.length === 0 ? (
            <EmptyState
              icon={<Sparkles className="w-5 h-5" />}
              title="No latency samples recorded"
              description="Latency measurements appear as new complaints are analyzed by the AI pipeline."
              className="border-none shadow-none py-8"
            />
          ) : (
            <div className="h-[240px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.inference_series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 12,
                      border: 'none',
                      backgroundColor: 'rgba(15,23,42,0.92)',
                      color: '#fff',
                      fontSize: 12,
                    }}
                  />
                  <Line type="monotone" dataKey="inference_time_ms" name="Latency (ms)" stroke="#0284c7" strokeWidth={2.5} dot={{ r: 4 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="portal-card p-5">
          <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1">
            Department Routing Accuracy (Verified)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Breakdown of AI routing correctness across verified complaints
          </p>
          {data.department_accuracy.length === 0 ? (
            <EmptyState
              icon={<Route className="w-5 h-5" />}
              title="Awaiting verified feedback"
              description="Verify pending items in Feedback & Review to populate per-department accuracy scores."
              className="border-none shadow-none py-8"
            />
          ) : (
            <div className="space-y-3">
              {data.department_accuracy.map((d) => (
                <div key={d.department} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">{d.department}</span>
                    <span className="font-bold tabular-nums text-slate-900 dark:text-white">
                      {d.accuracy_pct ?? 0}% ({d.correct}/{d.total})
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-brand-600 to-emerald-500"
                      style={{ width: `${d.accuracy_pct ?? 0}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Model Breakdown */}
      {data.model_breakdown.length > 0 && (
        <div className="portal-card p-5">
          <h2 className="text-base font-bold text-slate-900 dark:text-white mb-3">Model Breakdown</h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.model_breakdown.map((m) => (
              <div key={m.model} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs space-y-1">
                <p className="font-mono font-bold text-slate-900 dark:text-white truncate">{m.model}</p>
                <p className="text-slate-500">{m.count} complaint(s) analyzed</p>
                <p className="text-sky-600 dark:text-sky-400 font-semibold">
                  Avg latency: {formatMs(m.avg_inference_ms)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
