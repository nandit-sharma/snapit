import { cn, severityLabel, statusLabel } from '../../utils/format';

export function StatusBadge({ status }: { status?: string | null }) {
  const s = (status || 'submitted').toLowerCase();
  const styles: Record<string, string> = {
    submitted:
      'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70',
    under_review:
      'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800/70',
    assigned:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/70',
    in_progress:
      'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800/70',
    resolved:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70',
    rejected:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/70',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap',
        styles[s] || 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
      )}
    >
      <span
        className={cn(
          'w-1.5 h-1.5 rounded-full',
          s === 'submitted' && 'bg-amber-500',
          s === 'under_review' && 'bg-violet-500',
          s === 'assigned' && 'bg-sky-500',
          s === 'in_progress' && 'bg-blue-500 animate-pulse',
          s === 'resolved' && 'bg-emerald-500',
          s === 'rejected' && 'bg-rose-500'
        )}
      />
      {statusLabel(s)}
    </span>
  );
}

export function SeverityBadge({ severity }: { severity?: string | null }) {
  const s = (severity || 'medium').toLowerCase();
  const styles: Record<string, string> = {
    critical:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800/80',
    high:
      'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800/70',
    medium:
      'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70',
    low:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap',
        styles[s] || 'bg-slate-100 text-slate-700 border-slate-200'
      )}
    >
      {s === 'critical' && (
        <span className="relative flex h-2 w-2">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500" />
        </span>
      )}
      {severityLabel(s)}
    </span>
  );
}

export function VerificationBadge({ status }: { status: string }) {
  const s = status.toLowerCase();
  const cls =
    s === 'verified'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
      : s === 'rejected'
      ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
      : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize', cls)}>
      {s}
    </span>
  );
}
