import React, { useEffect, useRef, useState } from 'react';
import { cn } from '../../utils/format';

export type ActionButtonVariant = 'primary' | 'secondary' | 'danger' | 'success' | 'ghost';
export type ActionButtonSize = 'sm' | 'md' | 'lg';
type VisualState = 'idle' | 'loading' | 'success' | 'error';

interface Ripple {
  id: number;
  x: number;
  y: number;
  size: number;
}

interface ActionButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> {
  variant?: ActionButtonVariant;
  size?: ActionButtonSize;
  loading?: boolean;
  loadingText?: string;
  successText?: string;
  icon?: React.ReactNode;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void | Promise<unknown>;
  fullWidth?: boolean;
  burstOnClick?: boolean;
}

let rippleCounter = 1;

const BURST_PARTICLES = [
  { tx: '-36px', ty: '-24px', color: 'bg-sky-300' },
  { tx: '38px', ty: '-22px', color: 'bg-indigo-300' },
  { tx: '-42px', ty: '8px', color: 'bg-cyan-300' },
  { tx: '44px', ty: '10px', color: 'bg-emerald-300' },
  { tx: '-20px', ty: '-36px', color: 'bg-white' },
  { tx: '22px', ty: '-34px', color: 'bg-amber-200' },
  { tx: '-22px', ty: '30px', color: 'bg-blue-200' },
  { tx: '24px', ty: '28px', color: 'bg-violet-300' },
];

/**
 * Tactile kinetic button with:
 * - Click shockwave ripple originating at cursor coordinates
 * - Radial spark particle burst on trigger
 * - Smooth spring press detent
 * - Dual counter-rotating orbital loader + diagonal energy shimmer during async work
 * - Morphing SVG checkmark pop on resolve, micro-shake on rejection
 */
export function ActionButton({
  variant = 'primary',
  size = 'md',
  loading: externalLoading = false,
  loadingText,
  successText,
  icon,
  children,
  onClick,
  fullWidth = false,
  burstOnClick = true,
  className,
  disabled,
  type = 'button',
  ...rest
}: ActionButtonProps) {
  const [internalState, setInternalState] = useState<VisualState>('idle');
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [burstKey, setBurstKey] = useState(0);
  const [showBurst, setShowBurst] = useState(false);
  const [pressed, setPressed] = useState(false);
  const resetTimerRef = useRef<number | null>(null);

  const effectiveState: VisualState = externalLoading ? 'loading' : internalState;
  const isBusy = effectiveState === 'loading';

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    };
  }, []);

  const spawnRipple = (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sizePx = Math.max(rect.width, rect.height) * 0.65;
    const x = e.clientX ? e.clientX - rect.left - sizePx / 2 : rect.width / 2 - sizePx / 2;
    const y = e.clientY ? e.clientY - rect.top - sizePx / 2 : rect.height / 2 - sizePx / 2;
    const id = rippleCounter++;
    setRipples((prev) => [...prev.slice(-2), { id, x, y, size: sizePx }]);
    window.setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 680);
  };

  const handleClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (disabled || isBusy) {
      e.preventDefault();
      return;
    }

    spawnRipple(e);
    if (burstOnClick) {
      setBurstKey((k) => k + 1);
      setShowBurst(true);
      window.setTimeout(() => setShowBurst(false), 620);
    }

    if (!onClick) return;

    const result = onClick(e);
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
      setInternalState('loading');
      try {
        await result;
        setInternalState('success');
        resetTimerRef.current = window.setTimeout(() => setInternalState('idle'), 1100);
      } catch {
        setInternalState('error');
        resetTimerRef.current = window.setTimeout(() => setInternalState('idle'), 950);
      }
    }
  };

  const sizeCls =
    size === 'sm'
      ? 'px-3 py-1.5 text-xs gap-1.5 rounded-xl min-h-[32px]'
      : size === 'lg'
      ? 'px-5 py-3 text-sm gap-2.5 rounded-2xl min-h-[46px]'
      : 'px-4 py-2.5 text-sm gap-2 rounded-xl min-h-[40px]';

  const variantCls =
    effectiveState === 'success'
      ? 'bg-emerald-600 text-white border border-emerald-500 shadow-glow-emerald'
      : effectiveState === 'error'
      ? 'bg-rose-600 text-white border border-rose-500 shadow-glow-rose animate-btn-shake'
      : variant === 'primary'
      ? 'bg-gradient-to-r from-brand-700 via-brand-600 to-sky-600 hover:from-brand-600 hover:via-brand-500 hover:to-sky-500 text-white border border-brand-500/40 shadow-glow'
      : variant === 'danger'
      ? 'bg-gradient-to-r from-rose-600 to-orange-600 hover:from-rose-500 hover:to-orange-500 text-white border border-rose-500/30 shadow-glow-rose'
      : variant === 'success'
      ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white border border-emerald-500/30 shadow-glow-emerald'
      : variant === 'ghost'
      ? 'bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-700 dark:text-slate-200 border border-transparent'
      : 'bg-white dark:bg-slate-800/90 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 shadow-sm';

  return (
    <div className={cn('relative inline-flex', fullWidth && 'w-full')}>
      {/* Radial spark particle burst */}
      {showBurst && (
        <span
          key={burstKey}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center z-20"
        >
          {BURST_PARTICLES.map((p, idx) => (
            <span
              key={idx}
              style={{ ['--tx' as string]: p.tx, ['--ty' as string]: p.ty }}
              className={cn(
                'absolute w-1.5 h-1.5 rounded-full animate-particle-burst shadow-sm',
                variant === 'secondary' || variant === 'ghost' ? 'bg-brand-500' : p.color
              )}
            />
          ))}
        </span>
      )}

      <button
        type={type}
        disabled={disabled || isBusy}
        onMouseDown={() => setPressed(true)}
        onMouseUp={() => setPressed(false)}
        onMouseLeave={() => setPressed(false)}
        onClick={handleClick}
        className={cn(
          'relative overflow-hidden inline-flex items-center justify-center font-semibold tracking-tight select-none transition-all duration-200',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-surface-dark',
          'disabled:opacity-60 disabled:cursor-not-allowed',
          pressed && !isBusy ? 'scale-[0.94]' : 'scale-100',
          effectiveState === 'success' && 'animate-btn-pop',
          isBusy && 'ring-2 ring-brand-400/50 dark:ring-sky-400/40 cursor-wait',
          sizeCls,
          variantCls,
          fullWidth && 'w-full',
          className
        )}
        {...rest}
      >
        {/* Shockwave click ripples */}
        {ripples.map((r) => (
          <span
            key={r.id}
            aria-hidden="true"
            style={{
              left: r.x,
              top: r.y,
              width: r.size,
              height: r.size,
            }}
            className="pointer-events-none absolute rounded-full bg-white/40 dark:bg-sky-300/35 animate-btn-ripple"
          />
        ))}

        {/* Diagonal energy shimmer while loading */}
        {isBusy && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-btn-shimmer"
          />
        )}

        {/* Content morph */}
        <span className="relative z-10 inline-flex items-center justify-center gap-2">
          {effectiveState === 'loading' ? (
            <>
              <span className="relative w-4 h-4 shrink-0 flex items-center justify-center">
                <span className="absolute inset-0 rounded-full border-2 border-current/25 border-t-current animate-btn-orbit" />
                <span className="absolute inset-[3px] rounded-full border-[1.5px] border-transparent border-b-current animate-btn-orbit-rev" />
                <span className="w-1 h-1 rounded-full bg-current animate-pulse" />
              </span>
              <span className="whitespace-nowrap">{loadingText || 'Processing…'}</span>
            </>
          ) : effectiveState === 'success' ? (
            <>
              <svg
                className="w-4 h-4 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path
                  d="M5 13l4 4L19 7"
                  strokeDasharray="24"
                  strokeDashoffset="24"
                  className="animate-draw-check"
                />
              </svg>
              <span className="whitespace-nowrap">{successText || 'Done!'}</span>
            </>
          ) : effectiveState === 'error' ? (
            <>
              <span className="w-2 h-2 rounded-full bg-white animate-ping" />
              <span className="whitespace-nowrap">Retry</span>
            </>
          ) : (
            <>
              {icon && <span className="shrink-0 flex items-center">{icon}</span>}
              <span>{children}</span>
            </>
          )}
        </span>
      </button>
    </div>
  );
}
