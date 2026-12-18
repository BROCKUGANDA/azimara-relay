'use client'

// Custom application states — branded error boundaries, boot/loading screens
// and skeleton loaders. Every asynchronous surface in the app falls back to one
// of these components instead of a generic spinner or a flash of empty data.
//
// Design language: PRD §8 — deep navy surfaces (#0F1726), hairline borders
// (#223049), teal relay accent (#B47AFF), red for contained failures.

import React, { useEffect, useState } from 'react'
import { AlertTriangle, ChevronDown, Copy, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { VinylRecord } from './motion'
import { haptic } from '@/lib/client/motion'
import { resolveRelayError, type RelayErrorInfo } from '@/lib/client/error-codes'

// ─── View-level error boundary ──────────────────────────────────────────────
// Next.js error.tsx catches failures at the page segment; inside a hash-routed
// SPA that means one crashing view would replace the entire shell including
// navigation. This boundary is mounted per-view so a crash is contained to the
// content area: the sidebar, topbar and session all stay alive.

type ViewBoundaryProps = { children: React.ReactNode; navigate: (to: string) => void }
type ViewBoundaryState = { error: Error | null; showDetail: boolean; copied: boolean }

export class ViewBoundary extends React.Component<ViewBoundaryProps, ViewBoundaryState> {
  state: ViewBoundaryState = { error: null, showDetail: false, copied: false }

  static getDerivedStateFromError(error: Error): Partial<ViewBoundaryState> {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Ops breadcrumb — never swallowed silently.
    console.error('[relay:view-boundary]', error, info.componentStack)
    haptic('blocked')
  }

  render() {
    const { error, showDetail, copied } = this.state
    if (!error) return this.props.children
    return (
      <div className="relay-glass relay-glow-border mx-auto mt-8 flex max-w-lg flex-col items-center gap-4 rounded-2xl px-6 py-10 text-center sm:px-8">
        <VinylRecord state="failed" size={64} />
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FF6B7D]/30 bg-[#FF6B7D]/10 px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wide text-[color:var(--relay-danger)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#FF6B7D]" /> RLY-9999
        </span>
        <div>
          <h2 className="text-base font-semibold">This view hit an unexpected error</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-dim">
            The failure was contained to this screen — your session, navigation and data are unaffected.
          </p>
          <p className="mt-2 text-xs leading-relaxed text-secondary">Retry, and contact support with the reference code if it persists.</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button
            size="sm"
            className="bg-[#B47AFF] font-medium text-[#0A0612] hover:bg-[#B47AFF]/90"
            onClick={() => { haptic('tap'); this.setState({ error: null, showDetail: false, copied: false }) }}
          >
            Try again
          </Button>
          <Button size="sm" variant="outline" className="border-border" onClick={() => this.props.navigate('/app')}>
            Back to overview
          </Button>
        </div>
        <button
          className="flex items-center gap-1 text-[11px] text-dim hover:text-secondary"
          onClick={() => this.setState((s) => ({ showDetail: !s.showDetail }))}
          aria-expanded={showDetail}
        >
          Technical details <ChevronDown className={cn('h-3 w-3 transition-transform', showDetail && 'rotate-180')} />
        </button>
        {showDetail ? (
          <div className="w-full space-y-2 rounded-lg border border-border bg-sidebar p-3 text-left">
            <p className="break-words font-mono text-[11px] text-[#FF6B7D]/90">{error.message || String(error)}</p>
            <button
              className="flex items-center gap-1.5 text-[11px] text-dim hover:text-[color:var(--relay-lilac)]"
              onClick={() => {
                const payload = `${error.message}\n\n${error.stack ?? ''}`
                if (navigator.clipboard?.writeText) {
                  navigator.clipboard.writeText(payload).then(
                    () => this.setState({ copied: true }),
                    () => undefined,
                  )
                }
              }}
            >
              {copied ? <Check className="h-3 w-3 text-[color:var(--relay-success)]" /> : <Copy className="h-3 w-3" />}
              {copied ? 'Copied' : 'Copy for support'}
            </button>
          </div>
        ) : null}
      </div>
    )
  }
}

// ─── Boot splash (session initialization) ───────────────────────────────────
// Branded first-paint screen shown while the session cookie is verified.

const BOOT_STAGES = ['Establishing secure session…', 'Verifying workspace access…', 'Preparing your relay…']

export function BootSplash() {
  const [stage, setStage] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setStage((s) => Math.min(s + 1, BOOT_STAGES.length - 1)), 1100)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-background relay-grid-bg" role="status" aria-live="polite">
      <div className="relay-aurora" aria-hidden />
      <div className="relative flex flex-col items-center">
        <VinylRecord state="spinning" size={96} className="relay-float-slow" />
        <div className="mt-6 text-[15px] font-semibold tracking-tight">
          AZIMARA <span className="text-[color:var(--relay-lilac)]">RELAY</span>
        </div>
        <div className="mt-2 h-4 text-xs text-dim">{BOOT_STAGES[stage]}</div>
        <div className="mt-6 h-0.5 w-44 overflow-hidden rounded-full bg-secondary">
          <div className="relay-progress-bar h-full w-1/3 rounded-full" style={{ background: 'var(--rail-gradient)' }} />
        </div>
        <div className="mt-3 font-mono text-[10px] uppercase tracking-[0.2em] text-dim">settlement record · establishing</div>
      </div>
    </div>
  )
}

// ─── Skeleton primitives ────────────────────────────────────────────────────
// Shimmering placeholders shaped like the real content they replace, so
// layout doesn't jump when data arrives.

export function TableSkeleton({ rows = 6, cols = 4, minWidth = 640 }: { rows?: number; cols?: number; minWidth?: number }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border" aria-hidden>
      <div style={{ minWidth }}>
        <div className="flex gap-4 border-b border-[color:var(--border-subtle)] bg-sidebar px-4 py-3">
          {Array.from({ length: cols }).map((_, i) => (
            <div key={i} className={cn('h-3 rounded bg-accent', i === 0 ? 'w-28' : 'flex-1')} style={{ animationDelay: `${i * 60}ms` }} />
          ))}
        </div>
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-4 border-b border-[#182438]/60 px-4 py-3.5 last:border-0">
            <div className="h-3 w-28 shrink-0 rounded bg-secondary relay-shimmer" style={{ animationDelay: `${r * 70}ms` }} />
            <div className="h-3 min-w-0 flex-1 rounded bg-secondary relay-shimmer" style={{ animationDelay: `${r * 70 + 40}ms` }} />
            <div className="hidden h-3 w-20 rounded bg-secondary relay-shimmer sm:block" style={{ animationDelay: `${r * 70 + 80}ms` }} />
          </div>
        ))}
      </div>
    </div>
  )
}

export function MetricSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-hidden>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rounded-xl border border-border bg-card p-4">
          <div className="h-2.5 w-20 rounded bg-accent relay-shimmer" style={{ animationDelay: `${i * 90}ms` }} />
          <div className="mt-3 h-7 w-24 rounded bg-secondary relay-shimmer" style={{ animationDelay: `${i * 90 + 50}ms` }} />
        </div>
      ))}
    </div>
  )
}

export function ChartSkeleton() {
  const BARS = [42, 68, 35, 82, 55, 47, 74, 60, 38, 88, 52, 66]
  return (
    <div className="flex h-36 items-end gap-2 px-1" aria-hidden>
      {BARS.map((h, i) => (
        <div
          key={i}
          className="flex-1 rounded-t bg-secondary relay-shimmer"
          style={{ height: `${h}%`, animationDelay: `${i * 60}ms` }}
        />
      ))}
    </div>
  )
}

export function ListSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 rounded-lg border border-border/60 bg-card/60 px-3 py-3">
          <div className="h-7 w-7 shrink-0 rounded-full bg-accent relay-shimmer" style={{ animationDelay: `${i * 60}ms` }} />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="h-2.5 w-1/3 rounded bg-secondary relay-shimmer" style={{ animationDelay: `${i * 60 + 30}ms` }} />
            <div className="h-2.5 w-2/3 rounded bg-secondary relay-shimmer" style={{ animationDelay: `${i * 60 + 60}ms` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

export function DetailSkeleton() {
  return (
    <div className="space-y-3" aria-hidden>
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="flex items-center justify-between gap-4 rounded-lg border border-border/60 px-4 py-3">
          <div className="h-2.5 w-24 rounded bg-accent relay-shimmer" style={{ animationDelay: `${i * 70}ms` }} />
          <div className="h-2.5 w-40 rounded bg-secondary relay-shimmer" style={{ animationDelay: `${i * 70 + 40}ms` }} />
        </div>
      ))}
    </div>
  )
}

export function CardSkeleton() {
  return (
    <div className="rounded-xl border border-border bg-card p-4" aria-hidden>
      <div className="h-3 w-28 rounded bg-accent relay-shimmer" />
      <div className="mt-3 space-y-2">
        <div className="h-2.5 w-full rounded bg-secondary relay-shimmer" style={{ animationDelay: '60ms' }} />
        <div className="h-2.5 w-5/6 rounded bg-secondary relay-shimmer" style={{ animationDelay: '120ms' }} />
        <div className="h-2.5 w-2/3 rounded bg-secondary relay-shimmer" style={{ animationDelay: '180ms' }} />
      </div>
    </div>
  )
}

export function PanelSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-2" aria-hidden>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center justify-between rounded-lg border border-border bg-sidebar px-3 py-2.5">
          <div className="h-2.5 w-32 rounded bg-secondary relay-shimmer" style={{ animationDelay: `${i * 80}ms` }} />
          <div className="h-2.5 w-16 rounded bg-accent relay-shimmer" style={{ animationDelay: `${i * 80 + 40}ms` }} />
        </div>
      ))}
    </div>
  )
}

// ─── RelayErrorNotice ───────────────────────────────────────────────────────
// The standard result surface for a failed request. Shows the human-facing
// RLY-#### reference, a plain-language cause, the next action and a motion
// treatment that matches severity. The underlying API code is unchanged.
export function RelayErrorNotice({
  code,
  message,
  title,
  onRetry,
  onBack,
  compact = false,
}: {
  code?: string
  message?: string
  title?: string
  onRetry?: () => void
  onBack?: () => void
  compact?: boolean
}) {
  const info: RelayErrorInfo = resolveRelayError(code, message)
  useEffect(() => {
    haptic(info.haptic)
  }, [code, message, info.haptic])

  const motionClass =
    info.motion === 'shake' ? 'relay-error-shake' : info.motion === 'pulse' ? 'relay-error-pulse' : ''
  const tone =
    info.severity === 'critical' || info.severity === 'error'
      ? 'border-[#FF6B7D]/30 bg-[#FF6B7D]/10 text-[color:var(--relay-danger)]'
      : 'border-[#F2BB62]/30 bg-[#F2BB62]/10 text-[color:var(--relay-warning)]'

  return (
    <div
      role="alert"
      className={cn('relay-glass flex flex-col gap-3 rounded-xl border text-left', compact ? 'p-3' : 'p-5', motionClass)}
    >
      <div className="flex items-start gap-3">
        {info.motion === 'record-stop' ? (
          <VinylRecord state="failed" size={compact ? 32 : 44} />
        ) : (
          <span className={cn('flex shrink-0 items-center justify-center rounded-lg border', tone, compact ? 'h-7 w-7' : 'h-9 w-9')}>
            <AlertTriangle className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wide', tone)}>{info.code}</span>
            <span className="text-sm font-semibold">{title ?? info.title}</span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-secondary">{info.message}</p>
          {info.action ? <p className="mt-1 text-xs leading-relaxed text-dim">{info.action}</p> : null}
        </div>
      </div>
      {onRetry || onBack ? (
        <div className="flex flex-wrap gap-2">
          {onRetry ? (
            <Button size="sm" className="bg-[#B47AFF] font-medium text-[#0A0612] hover:bg-[#B47AFF]/90" onClick={() => { haptic('tap'); onRetry() }}>
              Try again
            </Button>
          ) : null}
          {onBack ? (
            <Button size="sm" variant="outline" className="border-border" onClick={onBack}>
              Go back
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
