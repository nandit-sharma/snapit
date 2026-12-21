import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  Settings,
  AlertOctagon,
  AlarmClock,
  Sparkles,
  RefreshCw,
  AlertTriangle,
  Save,
} from 'lucide-react';
import { apiFetch } from '../services/api';
import { AdminSettings, AlertItem, NotificationsData } from '../types';
import { ActionButton } from '../components/ui/ActionButton';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews';
import { useToast } from '../context/ToastContext';
import { formatRelativeTime } from '../utils/format';

export function NotificationsSettingsPage() {
  const toast = useToast();
  const navigate = useNavigate();

  const [alerts, setAlerts] = useState<NotificationsData | null>(null);
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [persisted, setPersisted] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [alertTab, setAlertTab] = useState<'all' | 'critical' | 'overdue' | 'feedback'>('all');

  const load = useCallback(async () => {
    setError(null);
    try {
      const [nRes, sRes] = await Promise.all([
        apiFetch<NotificationsData>('/admin/portal/notifications'),
        apiFetch<{ settings: AdminSettings; persisted: boolean }>('/admin/portal/settings'),
      ]);
      setAlerts(nRes);
      setSettings(sRes.settings);
      setPersisted(sRes.persisted);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading notifications & settings');
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  const handleSaveSettings = async () => {
    if (!settings) return;
    try {
      const res = await apiFetch<{ settings: AdminSettings; persisted: boolean }>(
        '/admin/portal/settings',
        {
          method: 'PATCH',
          body: JSON.stringify({
            campus_name: settings.campus_name,
            sla_hours_critical: Number(settings.sla_hours_critical),
            sla_hours_high: Number(settings.sla_hours_high),
            sla_hours_medium: Number(settings.sla_hours_medium),
            sla_hours_low: Number(settings.sla_hours_low),
            notify_critical: settings.notify_critical,
            notify_overdue: settings.notify_overdue,
            notify_pending_feedback: settings.notify_pending_feedback,
            auto_escalate_overdue: settings.auto_escalate_overdue,
            campus_center_lat:
              settings.campus_center_lat !== null && settings.campus_center_lat !== undefined
                ? Number(settings.campus_center_lat)
                : null,
            campus_center_lng:
              settings.campus_center_lng !== null && settings.campus_center_lng !== undefined
                ? Number(settings.campus_center_lng)
                : null,
          }),
        }
      );
      setSettings(res.settings);
      setPersisted(res.persisted);
      toast.success('Settings saved', 'SLA & alert preferences updated');
      await load();
    } catch (err) {
      toast.error('Could not save settings', err instanceof Error ? err.message : undefined);
      throw err;
    }
  };

  if (loading && !alerts) return <LoadingState label="Loading alerts & administrative settings…" />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!alerts || !settings) return null;

  const visibleAlerts: AlertItem[] =
    alertTab === 'critical'
      ? alerts.critical
      : alertTab === 'overdue'
      ? alerts.overdue
      : alertTab === 'feedback'
      ? alerts.pending_feedback
      : [...alerts.critical, ...alerts.overdue, ...alerts.pending_feedback];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
      {/* Left: Notifications Feed */}
      <div className="xl:col-span-3 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Bell className="w-5 h-5 text-brand-600 dark:text-sky-400" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Live Alerts ({alerts.counts.total})
            </h2>
          </div>
          <ActionButton
            variant="secondary"
            size="sm"
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            loadingText="Checking…"
            onClick={load}
          >
            Refresh
          </ActionButton>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            { id: 'all' as const, label: `All (${alerts.counts.total})` },
            { id: 'critical' as const, label: `Critical (${alerts.counts.critical})` },
            { id: 'overdue' as const, label: `Overdue (${alerts.counts.overdue})` },
            { id: 'feedback' as const, label: `Pending Feedback (${alerts.counts.pending_feedback})` },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setAlertTab(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                alertTab === t.id
                  ? 'bg-brand-600 text-white border-brand-600'
                  : 'bg-white dark:bg-surface-darkCard text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {visibleAlerts.length === 0 ? (
          <EmptyState
            icon={<Bell className="w-6 h-6 text-emerald-500" />}
            title="All clear!"
            description="No critical complaints, overdue SLA breaches, or pending AI feedback alerts match this view."
          />
        ) : (
          <div className="space-y-2.5">
            {visibleAlerts.map((a) => {
              const Icon =
                a.type === 'critical'
                  ? AlertOctagon
                  : a.type === 'overdue'
                  ? AlarmClock
                  : Sparkles;
              const tone =
                a.type === 'critical'
                  ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400'
                  : a.type === 'overdue'
                  ? 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400'
                  : 'bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400';

              return (
                <button
                  key={a.id}
                  onClick={() => {
                    if (a.type === 'pending_feedback') navigate('/feedback');
                    else if (a.complaint_id) navigate(`/complaints?selected=${a.complaint_id}`);
                  }}
                  className="w-full portal-card-hover p-4 flex items-start gap-3 text-left"
                >
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${tone}`}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{a.title}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">{a.subtitle}</p>
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0 whitespace-nowrap">
                    {formatRelativeTime(a.created_at)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Right: Configurable Admin Settings */}
      <div className="xl:col-span-2 space-y-4">
        <div className="flex items-center gap-2">
          <Settings className="w-5 h-5 text-brand-600 dark:text-sky-400" />
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Administrative Settings</h2>
        </div>

        {!persisted && (
          <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Using default SLA thresholds. Run <code>backend/migrations/001_admin_portal_schema.sql</code> in Supabase
              SQL Editor to persist changes to <code>admin_settings</code>.
            </span>
          </div>
        )}

        <div className="portal-card p-5 space-y-4">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Campus Name</label>
            <input
              value={settings.campus_name}
              onChange={(e) => setSettings({ ...settings, campus_name: e.target.value })}
              className="portal-input"
            />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">SLA Targets (Hours)</p>
            <div className="grid grid-cols-2 gap-3">
              {[
                { key: 'sla_hours_critical' as const, label: 'Critical' },
                { key: 'sla_hours_high' as const, label: 'High' },
                { key: 'sla_hours_medium' as const, label: 'Medium' },
                { key: 'sla_hours_low' as const, label: 'Low' },
              ].map((f) => (
                <div key={f.key} className="space-y-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">{f.label}</label>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={settings[f.key]}
                    onChange={(e) => setSettings({ ...settings, [f.key]: Number(e.target.value) })}
                    className="portal-input"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Notification Preferences</p>
            {[
              { key: 'notify_critical' as const, label: 'Critical unresolved complaints' },
              { key: 'notify_overdue' as const, label: 'SLA overdue escalations' },
              { key: 'notify_pending_feedback' as const, label: 'Pending AI feedback reviews' },
              { key: 'auto_escalate_overdue' as const, label: 'Auto-flag overdue for priority review' },
            ].map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between gap-3 py-2 border-b last:border-b-0 border-slate-100 dark:border-slate-800 text-xs cursor-pointer"
              >
                <span className="text-slate-700 dark:text-slate-200 font-medium">{item.label}</span>
                <input
                  type="checkbox"
                  checked={settings[item.key]}
                  onChange={(e) => setSettings({ ...settings, [item.key]: e.target.checked })}
                  className="rounded border-slate-300 text-brand-600 focus:ring-brand-500 h-4 w-4"
                />
              </label>
            ))}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Campus Center Coordinates (Optional)
            </p>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="number"
                step="any"
                placeholder="Latitude"
                value={settings.campus_center_lat ?? ''}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    campus_center_lat: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                className="portal-input font-mono text-xs"
              />
              <input
                type="number"
                step="any"
                placeholder="Longitude"
                value={settings.campus_center_lng ?? ''}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    campus_center_lng: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                className="portal-input font-mono text-xs"
              />
            </div>
          </div>

          <ActionButton
            fullWidth
            icon={<Save className="w-4 h-4" />}
            loadingText="Saving configuration…"
            successText="Saved!"
            onClick={handleSaveSettings}
          >
            Save Settings
          </ActionButton>
        </div>
      </div>
    </div>
  );
}
