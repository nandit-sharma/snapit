import { ReactNode } from 'react';
import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';
import { ActionButton } from './ActionButton';
import { cn } from '../../utils/format';

export function LoadingState({ label = 'Loading live campus data…' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-20 gap-4">
      <div className="relative w-12 h-12 flex items-center justify-center">
        <div className="absolute inset-0 rounded-full border-[3px] border-brand-200 dark:border-brand-900 border-t-brand-600 dark:border-t-sky-400 animate-btn-orbit" />
        <div className="absolute inset-2 rounded-full border-2 border-transparent border-b-sky-500 animate-btn-orbit-rev" />
        <div className="w-2 h-2 rounded-full bg-brand-600 dark:bg-sky-400 animate-pulse" />
      </div>
      <p className="text-sm font-medium text-slate-500 dark:text-slate-400">{label}</p>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void | Promise<unknown>;
}) {
  return (
    <div className="portal-card p-8 flex flex-col items-center justify-center text-center gap-3 border-rose-200 dark:border-rose-900/70">
      <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/60 flex items-center justify-center text-rose-600 dark:text-rose-400">
        <AlertCircle className="w-6 h-6" />
      </div>
      <h3 className="text-base font-bold text-slate-900 dark:text-white">Could not load data</h3>
      <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md">{message}</p>
      {onRetry && (
        <ActionButton
          variant="secondary"
          size="sm"
          icon={<RefreshCw className="w-3.5 h-3.5" />}
          onClick={onRetry}
          loadingText="Retrying…"
        >
          Retry
        </ActionButton>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
}: {
  title: string;
  description: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'portal-card p-10 flex flex-col items-center justify-center text-center gap-3',
        className
      )}
    >
      <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center text-slate-400">
        {icon || <Inbox className="w-6 h-6" />}
      </div>
      <h3 className="text-base font-bold text-slate-900 dark:text-white">{title}</h3>
      <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md">{description}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function StatCard({
  label,
  value,
  sublabel,
  icon,
  accent = 'blue',
  onClick,
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  icon: ReactNode;
  accent?: 'blue' | 'amber' | 'emerald' | 'rose' | 'violet' | 'slate';
  onClick?: () => void;
}) {
  const accentMap = {
    blue: 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400',
    amber: 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400',
    emerald: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400',
    rose: 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400',
    violet: 'bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400',
    slate: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  };
  return (
    <div
      onClick={onClick}
      className={cn(
        'portal-card p-5 flex items-start justify-between gap-4',
        onClick && 'portal-card-hover cursor-pointer'
      )}
    >
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {label}
        </p>
        <p className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white mt-1.5 font-display tabular-nums">
          {value}
        </p>
        {sublabel && (
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">{sublabel}</p>
        )}
      </div>
      <div className={cn('w-11 h-11 rounded-2xl flex items-center justify-center shrink-0', accentMap[accent])}>
        {icon}
      </div>
    </div>
  );
}
