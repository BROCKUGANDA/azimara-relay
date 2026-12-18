'use client'

import { useEffect, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import { useApi, api } from '@/lib/client/hooks'
import { ApiClientError } from '@/lib/client/api'
import { notifyError } from '@/lib/client/notify'
import { useSession, useRouter } from '@/lib/client/store'
import { openPaystackPopup } from '@/lib/client/paystack-inline'
import { formatDateTime } from '@/lib/client/format'
import { PageHeader, SectionCard, ErrorState, EmptyState, SetupRequiredState } from '../ui'
import { TableSkeleton, MetricSkeleton } from '../states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from 'sonner'
import {
  CheckCircle2, CreditCard, Copy, ExternalLink, Landmark, Wallet,
  RefreshCw, ShieldCheck, Clock, Loader2, QrCode, XCircle,
} from 'lucide-react'
import { cn } from '@/lib/utils'

type Collection = {
  enabled: boolean
  network: string
  mint: string
  decimals: number
  treasuryAddress: string
  treasuryAta: string
  explorerTreasury: string
  invoiceValidityHours: number
  rpcHealth: { ok: boolean; slot?: number; error?: string }
}

type Invoice = {
  id: string
  kind: string
  plan: string
  months: number
  amountBaseUnits: string
  amountUi: string
  currency: string
  network: string
  treasuryAddress: string
  status: 'PENDING' | 'CONFIRMED' | 'EXPIRED' | 'CANCELLED'
  provider: string
  providerReference: string | null
  checkoutUrl: string | null
  accessCode: string | null
  payUri: string
  explorerTreasury: string
  confirmedSignature: string | null
  explorerTx: string | null
  confirmedAt: string | null
  expiresAt: string
  createdAt: string
}

type BillingData = {
  subscription: { plan: string; status: string; seats: number; seatLimit: number; periodEnd: string } | null
  plan: string
  planStatus: string
  entitlements: { seats: number; maxBatchItems: number; monthlyPayments: number; aiRequestsPerMonth: number; apiKeys: number; treasuryWallets: number; exports: boolean; apiAccess: boolean; multiApprover: boolean; priceMonthlyUsd: number | null }
  usage: { paymentsThisMonth: number; members: number; activeKeys: number; activeWallets: number; paymentsLimit: number; seatsLimit: number; apiKeysLimit: number }
  plans: { id: string; seats: number; maxBatchItems: number; monthlyPayments: number; aiRequestsPerMonth: number; apiKeys: number; treasuryWallets: number; apiAccess: boolean; multiApprover: boolean; priceMonthlyUsd: number | null }[]
  billingEvents: { id: string; type: string; data: Record<string, unknown>; createdAt: string }[]
  invoices: Invoice[]
  collection: Collection
  collectionNote: string
  gateways: {
    solana: { enabled: boolean; network: string; currency: string }
    paystack: { enabled: boolean; currency: string | null; publicKey: string | null; usdRateConfigured: boolean; planCodes: string[] }
  }
}

function shortAddr(addr: string): string {
  return addr.length > 14 ? `${addr.slice(0, 8)}…${addr.slice(-6)}` : addr
}

async function copyText(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success(`${label} copied`)
  } catch {
    toast.error('Clipboard unavailable — copy manually')
  }
}

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const pct = Math.min(100, Math.round((used / Math.max(1, limit)) * 100))
  return (
    <div>
      <div className="flex items-center justify-between text-xs">
        <span className="text-secondary">{label}</span>
        <span className="font-mono tabular-nums text-dim">{used} / {limit}</span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-secondary">
        <div className={cn('h-full rounded-full', pct > 90 ? 'bg-[#FF6B7D]' : pct > 70 ? 'bg-[#F2BB62]' : 'bg-[#B47AFF]')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

const INVOICE_STATUS_TONE: Record<string, { text: string; border: string; bg: string }> = {
  PENDING: { text: 'text-[color:var(--relay-warning)]', border: 'border-[#F2BB62]/30', bg: 'bg-[#F2BB62]/10' },
  CONFIRMED: { text: 'text-[color:var(--relay-success)]', border: 'border-[#14F195]/30', bg: 'bg-[#14F195]/10' },
  EXPIRED: { text: 'text-muted-foreground', border: 'border-border', bg: 'bg-accent' },
  CANCELLED: { text: 'text-muted-foreground', border: 'border-border', bg: 'bg-accent' },
}

function InvoiceStatusBadge({ status }: { status: string }) {
  const tone = INVOICE_STATUS_TONE[status] ?? INVOICE_STATUS_TONE.EXPIRED
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium', tone.bg, tone.text, tone.border)}>
      {status === 'PENDING' ? <Clock className="h-3 w-3" /> : status === 'CONFIRMED' ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
      {status.charAt(0) + status.slice(1).toLowerCase()}
    </span>
  )
}

export function BillingView() {
  const session = useSession()
  const billing = useApi<BillingData>(['billing'], '/api/billing', { refetchInterval: 12_000 })
  const [activeInvoiceId, setActiveInvoiceId] = useState<string | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [claimSig, setClaimSig] = useState('')
  const [gatewayBusy, setGatewayBusy] = useState(false)
  const [checkout, setCheckout] = useState<{ invoice: Invoice; authorizationUrl: string } | null>(null)

  const d = billing.data
  const activeInvoice = useMemo(
    () => (d?.invoices ?? []).find((i) => i.id === activeInvoiceId) ?? null,
    [d, activeInvoiceId],
  )
  const canManage = ['OWNER', 'TREASURY_ADMIN'].includes(session.activeOrg?.role ?? '')

  // When the active invoice settles, refresh entitlements everywhere.
  const confirmedNow = activeInvoice?.status === 'CONFIRMED'
  useEffect(() => {
    if (confirmedNow) session.refresh()
  }, [confirmedNow])

  async function upgradeTo(plan: string) {
    try {
      const res = await api<{ invoiceRequired?: boolean; invoice?: Invoice; plan?: string; unchanged?: boolean }>('/api/billing', { json: { plan } })
      if (res.invoiceRequired && res.invoice) {
        setActiveInvoiceId(res.invoice.id)
        billing.refetch()
        toast.info(`Invoice created — pay ${res.invoice.amountUi} USDC to activate ${plan}`)
      } else if (res.plan) {
        toast.success(`Plan switched to ${res.plan}`)
        billing.refetch()
        session.refresh()
      }
    } catch (err) {
      notifyError(err, 'Plan change failed')
    }
  }

  async function renew(months: number) {
    try {
      const res = await api<{ invoice: Invoice }>('/api/billing/invoice', { json: { kind: 'RENEWAL', months } })
      setActiveInvoiceId(res.invoice.id)
      billing.refetch()
      toast.info(`Renewal invoice created — pay ${res.invoice.amountUi} USDC`)
    } catch (err) {
      notifyError(err, 'Could not create renewal invoice')
    }
  }

  async function cancelInvoice(id: string) {
    try {
      await api('/api/billing/invoice', { method: 'DELETE', json: { invoiceId: id } })
      toast.success('Invoice cancelled')
      if (activeInvoiceId === id) setActiveInvoiceId(null)
      billing.refetch()
    } catch (err) {
      notifyError(err, 'Cancel failed')
    }
  }

  // Card/bank checkout through Paystack: opens the branded checkout dialog,
  // which hosts Paystack's secure popup and polls server-side verification.
  async function payWithPaystack(plan: string) {
    setGatewayBusy(true)
    try {
      const res = await api<{ authorizationUrl: string; invoice: Invoice }>('/api/billing/paystack', { json: { plan } })
      setCheckout({ invoice: res.invoice, authorizationUrl: res.authorizationUrl })
    } catch (err) {
      notifyError(err, 'Could not start the card payment')
    } finally {
      setGatewayBusy(false)
    }
  }

  async function verifyPaystack(reference: string) {
    setGatewayBusy(true)
    try {
      const res = await api<{ invoice: Invoice; idempotent?: boolean; pending?: boolean; gatewayStatus?: string }>('/api/billing/paystack/verify', { json: { reference } })
      if (res.invoice.status === 'CONFIRMED') {
        toast.success(`${res.invoice.plan} activated — card payment confirmed`)
        billing.refetch()
        session.refresh()
      } else if (res.pending) {
        toast.info(`Payment not completed yet (${res.gatewayStatus ?? 'pending'})`)
      }
    } catch (err) {
      notifyError(err, 'Gateway verification failed')
    } finally {
      setGatewayBusy(false)
    }
  }

  // Paystack redirects back to /?paystack_reference=...: verify once, then
  // strip the parameter so a refresh cannot replay it.
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('paystack_reference')
    if (!ref) return
    const url = new URL(window.location.href)
    url.searchParams.delete('paystack_reference')
    window.history.replaceState(null, '', url.pathname + url.search + url.hash)
    void verifyPaystack(ref)
  }, [])

  async function verifyNow() {
    if (!claimSig.trim() || !activeInvoice) return
    setVerifying(true)
    try {
      const res = await api<{ invoice: Invoice; idempotent: boolean }>('/api/billing/verify', { json: { signature: claimSig.trim() } })
      if (res.invoice.status === 'CONFIRMED') {
        toast.success(`${res.invoice.plan} activated — payment confirmed on-chain`)
        setClaimSig('')
        billing.refetch()
        session.refresh()
      }
    } catch (err) {
      const info = notifyError(err, 'Verification failed')
      if (err instanceof ApiClientError && err.code === 'NO_MATCHING_PENDING_INVOICE') billing.refetch()
      void info
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Billing"
        description="Subscription plans gate real limits in code. Upgrades and renewals are paid in USDC on Solana mainnet-beta and settle automatically from the chain."
        breadcrumb={['Relay', 'Administration', 'Billing']}
      />
      {billing.isError ? <ErrorState message={String(billing.error)} retry={() => billing.refetch()} /> : null}
      {billing.isLoading ? (
        <div className="space-y-5">
          <MetricSkeleton count={4} />
          <TableSkeleton rows={5} cols={4} />
        </div>
      ) : null}
      {d ? (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-[#B47AFF]/30 bg-[#B47AFF]/5 p-4">
              <div className="text-[10px] uppercase tracking-wide text-[#B47AFF]/70">Current plan</div>
              <div className="mt-1 text-xl font-semibold text-[color:var(--relay-lilac)]">{d.plan}</div>
              <div className="text-xs text-dim">{d.planStatus} · renews {d.subscription ? formatDateTime(d.subscription.periodEnd) : '—'}</div>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="text-[10px] uppercase tracking-wide text-dim">Monthly price</div>
              <div className="mt-1 text-xl font-semibold tabular-nums">{d.entitlements.priceMonthlyUsd != null ? `${d.entitlements.priceMonthlyUsd} USDC` : 'Custom'}</div>
              <div className="text-xs text-dim">paid on {d.collection.network}</div>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="text-[10px] uppercase tracking-wide text-dim">Seats</div>
              <div className="mt-1 text-xl font-semibold tabular-nums">{d.usage.members}/{d.usage.seatsLimit}</div>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="text-[10px] uppercase tracking-wide text-dim">Payments this month</div>
              <div className="mt-1 text-xl font-semibold tabular-nums">{d.usage.paymentsThisMonth}/{d.usage.paymentsLimit}</div>
            </div>
          </div>

          <SectionCard
            className="mt-5"
            title="Payment collection — Solana mainnet-beta"
            description="Invoices settle from the real chain: the platform watches the treasury for the exact USDC amount, at finalized commitment."
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs">
                  <span className={cn('h-2 w-2 shrink-0 rounded-full', d.collection.rpcHealth.ok ? 'bg-[#14F195]' : 'bg-[#F2BB62]')} aria-hidden />
                  <span className="text-secondary">
                    {d.collection.rpcHealth.ok
                      ? `RPC healthy${d.collection.rpcHealth.slot ? ` · slot ${d.collection.rpcHealth.slot.toLocaleString('en-US')}` : ''}`
                      : 'RPC degraded — payment detection may be delayed (retains honest pending state, never fakes settlement)'}
                  </span>
                </div>
                <div className="rounded-lg border border-border bg-sidebar p-3">
                  <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-dim"><Landmark className="h-3 w-3" /> Treasury (USDC destination)</div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <code className="min-w-0 break-all font-mono text-[11px] text-secondary">{d.collection.treasuryAddress}</code>
                    <button onClick={() => copyText(d.collection.treasuryAddress, 'Treasury address')} className="rounded-md border border-border p-1.5 text-dim hover:text-[color:var(--relay-lilac)]" aria-label="Copy treasury address">
                      <Copy className="h-3 w-3" />
                    </button>
                    <a href={d.collection.explorerTreasury} target="_blank" rel="noreferrer" className="rounded-md border border-border p-1.5 text-dim hover:text-[color:var(--relay-lilac)]" aria-label="View treasury on Solana Explorer">
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  <div className="mt-2 text-[10px] text-dim">ATA: {shortAddr(d.collection.treasuryAta)} · mint: {shortAddr(d.collection.mint)} · {d.collection.decimals} decimals</div>
                </div>
                <div className="flex items-start gap-2 text-[11px] text-dim">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[color:var(--relay-lilac)]" />
                  Detection runs at `finalized` commitment every 60s; you can also paste a transaction signature below for instant verification. The platform never holds private keys.
                </div>
              </div>
              <div className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-sidebar p-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-dim">Renew subscription</div>
                  {d.entitlements.priceMonthlyUsd != null ? (
                    <div className="mt-1 text-sm text-secondary">
                      Extend the current <span className="font-semibold text-foreground">{d.plan}</span> period — {d.entitlements.priceMonthlyUsd} USDC / month, invoiced with a unique exact amount.
                    </div>
                  ) : (
                    <div className="mt-1 text-sm text-dim">Enterprise renewals are handled by contract (contact sales).</div>
                  )}
                </div>
                {canManage && d.entitlements.priceMonthlyUsd != null ? (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" className="bg-[#B47AFF] font-medium text-[#0A0612] hover:bg-[#B47AFF]/90" onClick={() => renew(1)}>
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Renew 1 month
                    </Button>
                    <Button size="sm" variant="outline" className="border-border" onClick={() => renew(12)}>Renew 12 months</Button>
                  </div>
                ) : null}
              </div>
            </div>
          </SectionCard>

          <SectionCard className="mt-5" title="Usage against entitlements" description="Limits are enforced server-side — the UI reflects the same values.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Meter label="Payments this month" used={d.usage.paymentsThisMonth} limit={d.usage.paymentsLimit} />
              <Meter label="Seats" used={d.usage.members} limit={d.usage.seatsLimit} />
              <Meter label="Active API keys" used={d.usage.activeKeys} limit={d.usage.apiKeysLimit} />
              <Meter label="Active wallets" used={d.usage.activeWallets} limit={d.entitlements.treasuryWallets} />
            </div>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              <span className={cn('rounded-full border px-2.5 py-1', d.entitlements.multiApprover ? 'border-[#14F195]/40 text-[color:var(--relay-success)]' : 'border-border text-dim')}>Multi-approver policies {d.entitlements.multiApprover ? 'included' : 'not included'}</span>
              <span className={cn('rounded-full border px-2.5 py-1', d.entitlements.apiAccess ? 'border-[#14F195]/40 text-[color:var(--relay-success)]' : 'border-border text-dim')}>Developer API {d.entitlements.apiAccess ? 'included' : 'not included'}</span>
              <span className={cn('rounded-full border px-2.5 py-1', d.entitlements.exports ? 'border-[#14F195]/40 text-[color:var(--relay-success)]' : 'border-border text-dim')}>Financial exports {d.entitlements.exports ? 'included' : 'not included'}</span>
            </div>
          </SectionCard>

          <SectionCard className="mt-5" title="Plans" description="Upgrades issue a USDC invoice and activate on on-chain settlement. Downgrades apply immediately (no payment owed).">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              {(d.plans ?? []).map((p) => {
                const isUpgrade = p.priceMonthlyUsd != null && p.priceMonthlyUsd > (d.entitlements.priceMonthlyUsd ?? 0)
                const isDowngrade = p.priceMonthlyUsd != null && p.priceMonthlyUsd <= (d.entitlements.priceMonthlyUsd ?? 0)
                return (
                  <div key={p.id} className={cn('rounded-xl border p-4', p.id === d.plan ? 'border-[#B47AFF]/50 bg-[#B47AFF]/5' : 'border-border bg-sidebar')}>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold">{p.id}</span>
                      {p.id === d.plan ? <CheckCircle2 className="h-4 w-4 text-[color:var(--relay-lilac)]" /> : null}
                    </div>
                    <div className="mt-1 text-lg font-semibold tabular-nums">{p.priceMonthlyUsd != null ? `${p.priceMonthlyUsd} USDC/mo` : 'Custom'}</div>
                    <div className="mt-2 space-y-1 text-[11px] text-dim">
                      <div>{p.seats} seats · {p.maxBatchItems} batch items</div>
                      <div>{p.monthlyPayments.toLocaleString('en-US')} payments/mo</div>
                      <div>{p.apiKeys} API keys · {p.aiRequestsPerMonth.toLocaleString('en-US')} AI req/mo</div>
                    </div>
                    {canManage && p.id !== d.plan ? (
                      p.priceMonthlyUsd == null ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="mt-3 w-full border-border"
                          onClick={() => {
                            const { navigate: nav } = useRouter.getState()
                            nav('/contact')
                            toast.info('Enterprise is priced by contract — tell us about your volume and we will respond by email')
                          }}
                        >
                          Contact sales
                        </Button>
                      ) : (
                        <>
                        <Button
                          size="sm"
                          onClick={() => upgradeTo(p.id)}
                          variant="outline"
                          className={cn('mt-3 w-full', isUpgrade ? 'border-[#B47AFF]/50 text-[color:var(--relay-lilac)] hover:bg-[#B47AFF]/10' : 'border-border')}
                        >
                          {isUpgrade ? `Pay ${p.priceMonthlyUsd} USDC` : `Switch to ${p.id}`}
                        </Button>
                        {isUpgrade && d.gateways?.paystack?.enabled ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={gatewayBusy || !d.gateways.paystack.usdRateConfigured}
                            title={d.gateways.paystack.usdRateConfigured ? undefined : 'PAYSTACK_USD_RATE is not configured on this deployment'}
                            onClick={() => payWithPaystack(p.id)}
                            className="mt-2 w-full border-border"
                          >
                            {gatewayBusy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <CreditCard className="mr-1.5 h-3.5 w-3.5" />}
                            Pay with card ({d.gateways.paystack.currency})
                          </Button>
                        ) : null}
                        </>
                      )
                    ) : null}
                    {isUpgrade && !canManage ? <div className="mt-3 text-[10px] text-dim">Upgrade requires billing access</div> : null}
                  </div>
                )
              })}
            </div>
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-[#B47AFF]/25 bg-[#B47AFF]/5 p-3 text-[11px] text-[color:var(--relay-lilac)]">
              <Wallet className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {d.collectionNote}
            </div>
          </SectionCard>

          <SectionCard className="mt-5" title="Invoices" description="Each invoice amount is unique (micro-suffix) so an incoming transfer matches exactly one invoice.">
            {(d.invoices ?? []).length === 0 ? (
              <EmptyState
                icon={<CreditCard className="h-6 w-6" />}
                title="No invoices yet"
                description="Upgrade or renewal invoices appear here with their on-chain settlement state."
              />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-sm" style={{ minWidth: 760 }}>
                  <thead>
                    <tr className="border-b border-border bg-sidebar">
                      <th className="whitespace-nowrap px-3 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-dim">Kind</th>
                      <th className="whitespace-nowrap px-3 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-dim">Plan</th>
                      <th className="whitespace-nowrap px-3 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-dim">Amount</th>
                      <th className="whitespace-nowrap px-3 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-dim">Status</th>
                      <th className="whitespace-nowrap px-3 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-dim">Created</th>
                      <th className="whitespace-nowrap px-3 py-2.5 text-left text-xs font-medium uppercase tracking-wide text-dim">Settled</th>
                      <th className="px-3 py-2.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {(d.invoices ?? []).map((inv, i) => (
                      <tr key={`${inv.id}-${i}`} className="border-b border-[color:var(--border-subtle)] transition-colors duration-150 last:border-0 hover:bg-secondary">
                        <td className="whitespace-nowrap px-3 py-3">{inv.kind === 'UPGRADE' ? 'Upgrade' : 'Renewal'}</td>
                        <td className="whitespace-nowrap px-3 py-3">{inv.plan}{inv.months > 1 ? ` ×${inv.months}mo` : ''}</td>
                        <td className="whitespace-nowrap px-3 py-3 font-mono tabular-nums">{inv.amountUi} {inv.currency}</td>
                        <td className="px-3 py-3"><InvoiceStatusBadge status={inv.status} /></td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs text-dim">{formatDateTime(inv.createdAt)}</td>
                        <td className="px-3 py-3 text-xs">
                          {inv.explorerTx ? (
                            <a href={inv.explorerTx} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[color:var(--relay-lilac)] hover:underline">
                              {formatDateTime(inv.confirmedAt ?? inv.createdAt)} <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : inv.status === 'PENDING' ? (
                            <button onClick={() => setActiveInvoiceId(inv.id)} className="text-[color:var(--relay-warning)] hover:underline">View payment</button>
                          ) : (
                            <span className="text-dim">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right">
                          {inv.status === 'PENDING' && canManage ? (
                            <button onClick={() => cancelInvoice(inv.id)} className="text-xs text-dim hover:text-[color:var(--relay-danger)]">Cancel</button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          <SectionCard className="mt-5" title="Billing events">
            <div className="space-y-1.5">
              {(d.billingEvents ?? []).length === 0 ? <div className="text-xs text-dim">No billing events yet.</div> : null}
              {(d.billingEvents ?? []).map((e) => (
                <div key={e.id} className="flex items-center justify-between rounded-lg border border-border bg-sidebar px-3 py-2 text-xs">
                  <span className="text-secondary">{e.type.replaceAll('_', ' ')}{typeof e.data?.to === 'string' ? ` → ${e.data.to}` : ''}{typeof e.data?.plan === 'string' && e.type !== 'PLAN_CHANGED' ? ` (${e.data.plan})` : ''}</span>
                  <span className="text-dim">{formatDateTime(e.createdAt)}</span>
                </div>
              ))}
            </div>
          </SectionCard>

          <PaymentDialog
            invoice={activeInvoice}
            onClose={() => { setActiveInvoiceId(null); setClaimSig('') }}
            claimSig={claimSig}
            setClaimSig={setClaimSig}
            verifying={verifying}
            onVerify={verifyNow}
            onCancel={() => activeInvoice && cancelInvoice(activeInvoice.id)}
            onGatewayVerify={(ref) => verifyPaystack(ref)}
            gatewayBusy={gatewayBusy}
          />

          <CheckoutDialog
            key={checkout?.invoice.id ?? 'no-checkout'}
            checkout={checkout}
            plans={d.plans ?? []}
            onClose={() => setCheckout(null)}
            onConfirmed={(inv) => {
              setCheckout(null)
              toast.success(`${inv.plan} activated — payment confirmed`)
              billing.refetch()
              session.refresh()
            }}
          />
        </>
      ) : null}
    </div>
  )
}

function PaymentDialog({
  invoice,
  onClose,
  claimSig,
  setClaimSig,
  verifying,
  onVerify,
  onCancel,
  onGatewayVerify,
  gatewayBusy,
}: {
  invoice: Invoice | null
  onClose: () => void
  claimSig: string
  setClaimSig: (v: string) => void
  verifying: boolean
  onVerify: () => void
  onCancel: () => void
  onGatewayVerify: (reference: string) => void
  gatewayBusy: boolean
}) {
  const [qr, setQr] = useState<{ id: string; url: string } | null>(null)
  const [qrErrorId, setQrErrorId] = useState<string | null>(null)

  useEffect(() => {
    if (!invoice || invoice.status !== 'PENDING' || !invoice.payUri) return
    let alive = true
    QRCode.toDataURL(invoice.payUri, { margin: 1, width: 232, color: { dark: '#0A101C', light: '#EAF2F6' }, errorCorrectionLevel: 'M' })
      .then((url) => { if (alive) setQr({ id: invoice.id, url }) })
      .catch(() => { if (alive) setQrErrorId(invoice.id) })
    return () => { alive = false }
  }, [invoice?.id, invoice?.status, invoice?.payUri])

  const confirmed = invoice?.status === 'CONFIRMED'
  const pending = invoice?.status === 'PENDING'

  return (
    <Dialog open={!!invoice} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto border-border bg-card">
        <DialogHeader>
          <DialogTitle className="text-left">
            {confirmed ? 'Payment confirmed' : invoice?.kind === 'UPGRADE' ? `Upgrade to ${invoice.plan}` : 'Renew subscription'}
          </DialogTitle>
          <DialogDescription className="text-left">
            {invoice ? `${invoice.plan}${invoice.months > 1 ? ` × ${invoice.months} months` : ''} — invoice created ${formatDateTime(invoice.createdAt)}` : ''}
          </DialogDescription>
        </DialogHeader>

        {invoice ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-sidebar p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-dim">Exact amount</div>
                  <div className="mt-0.5 font-mono text-2xl font-semibold tabular-nums text-[color:var(--relay-lilac)]">{invoice.amountUi} <span className="text-sm text-secondary">{invoice.currency}</span></div>
                </div>
                <InvoiceStatusBadge status={invoice.status} />
              </div>
              <div className="mt-2 text-[11px] text-dim">
                {invoice.provider === 'PAYSTACK'
                  ? 'Pay through the Paystack checkout (card, bank, USSD or transfer). The invoice settles only after the gateway confirms the charge.'
                  : <>Send this exact amount on <span className="text-secondary">{invoice.network}</span>. The unique suffix is how the payment is matched to this invoice.</>}
              </div>
            </div>

            {pending && invoice.provider !== 'PAYSTACK' ? (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-[auto_1fr] sm:items-start">
                  <div className="mx-auto rounded-xl border border-border bg-white p-2">
                    {qrErrorId === invoice.id ? (
                      <div className="flex h-[232px] w-[232px] flex-col items-center justify-center text-center text-xs text-[color:var(--relay-danger)]" role="status">
                        QR unavailable — use the address below
                      </div>
                    ) : qr && qr.id === invoice.id ? (
                      <img src={qr.url} width={232} height={232} alt="Solana Pay QR code for this invoice" />
                    ) : (
                      <div className="flex h-[232px] w-[232px] flex-col items-center justify-center gap-2 text-xs text-dim" role="status" aria-live="polite">
                        <Loader2 className="h-4 w-4 animate-spin" /> Rendering QR…
                      </div>
                    )}
                  </div>
                  <div className="space-y-3">
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-dim">Treasury (Solana mainnet)</div>
                      <div className="mt-1 break-all font-mono text-[11px] text-secondary">{invoice.treasuryAddress}</div>
                      <div className="mt-1.5 flex gap-2">
                        <Button size="sm" variant="outline" className="h-7 border-border px-2 text-xs" onClick={() => copyText(invoice.treasuryAddress, 'Treasury address')}>
                          <Copy className="mr-1 h-3 w-3" /> Address
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 border-border px-2 text-xs" onClick={() => copyText(invoice.amountUi, 'Amount')}>
                          <Copy className="mr-1 h-3 w-3" /> Amount
                        </Button>
                        <a href={invoice.explorerTreasury} target="_blank" rel="noreferrer" className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs text-dim hover:text-[color:var(--relay-lilac)]">
                          <ExternalLink className="h-3 w-3" /> Explorer
                        </a>
                      </div>
                    </div>
                    <div className="flex items-start gap-1.5 text-[11px] leading-relaxed text-dim">
                      <QrCode className="mt-0.5 h-3 w-3 shrink-0 text-[color:var(--relay-lilac)]" />
                      Scan with a Solana wallet (Phantom, Solflare…) — the Solana Pay URI pre-fills the exact USDC amount. On desktop, send manually with the exact amount shown.
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-[#F2BB62]/25 bg-[#F2BB62]/5 p-3">
                  <div className="text-xs font-medium text-[color:var(--relay-warning)]">Already paid? Verify instantly</div>
                  <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                    <input
                      value={claimSig}
                      onChange={(e) => setClaimSig(e.target.value)}
                      placeholder="Paste the transaction signature"
                      className="min-w-0 flex-1 rounded-md border border-border bg-sidebar px-2.5 py-2 font-mono text-[11px] text-secondary placeholder:text-dim focus:border-[#B47AFF]/50 focus:outline-none"
                      aria-label="Transaction signature"
                      spellCheck={false}
                    />
                    <Button size="sm" className="bg-[#B47AFF] font-medium text-[#0A0612] hover:bg-[#B47AFF]/90" disabled={verifying || claimSig.trim().length < 64} onClick={onVerify}>
                      {verifying ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />}
                      {verifying ? 'Reading chain…' : 'Verify payment'}
                    </Button>
                  </div>
                  <div className="mt-1.5 text-[10px] text-dim">
                    The platform fetches that transaction from the chain and checks the transfer to the treasury. Nothing is simulated; the invoice also settles automatically within ~1 minute of payment.
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-dim">
                  <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" /> Expires {formatDateTime(invoice.expiresAt)}</span>
                  <button onClick={onCancel} className="text-[#FF6B7D]/80 hover:text-[color:var(--relay-danger)]">Cancel invoice</button>
                </div>
              </>
            ) : null}

            {pending && invoice.provider === 'PAYSTACK' ? (
              <div className="space-y-3">
                <div className="rounded-lg border border-border bg-sidebar p-3 text-[11px] text-dim">
                  Gateway reference: <code className="font-mono text-secondary">{invoice.providerReference}</code>
                </div>
                <div className="flex flex-wrap gap-2">
                  {invoice.accessCode ? (
                    <Button
                      size="sm"
                      className="bg-[#B47AFF] font-medium text-[#0A0612] hover:bg-[#B47AFF]/90"
                      onClick={async () => {
                        try {
                          await openPaystackPopup(invoice.accessCode as string)
                          toast.info('Complete the payment in the Paystack window')
                        } catch (err) {
                          notifyError(err, 'Paystack checkout unavailable')
                        }
                      }}
                    >
                      <ShieldCheck className="mr-1.5 h-3.5 w-3.5" /> Pay now
                    </Button>
                  ) : null}
                  {invoice.checkoutUrl ? (
                    <Button size="sm" variant="outline" className="border-border" onClick={() => window.open(invoice.checkoutUrl as string, '_blank', 'noopener')}>
                      <CreditCard className="mr-1.5 h-3.5 w-3.5" /> Hosted checkout
                    </Button>
                  ) : null}
                  <Button size="sm" variant="outline" className="border-border" disabled={gatewayBusy || !invoice.providerReference} onClick={() => invoice.providerReference && onGatewayVerify(invoice.providerReference)}>
                    {gatewayBusy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />} I have paid — verify
                  </Button>
                </div>
                <div className="flex items-start gap-1.5 text-[11px] leading-relaxed text-dim">
                  <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-[color:var(--relay-lilac)]" />
                  Verification reads the charge from Paystack&apos;s API server-side, and the signed webhook settles it automatically. Nothing is granted without a confirmed charge.
                </div>
                <div className="flex items-center justify-between text-[11px] text-dim">
                  <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" /> Expires {formatDateTime(invoice.expiresAt)}</span>
                  <button onClick={onCancel} className="text-[#FF6B7D]/80 hover:text-[color:var(--relay-danger)]">Cancel invoice</button>
                </div>
              </div>
            ) : null}

            {confirmed ? (
              <div className="space-y-3 rounded-xl border border-[#14F195]/30 bg-[#14F195]/5 p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-[color:var(--relay-success)]">
                  <CheckCircle2 className="h-4 w-4" /> {invoice.amountUi} {invoice.currency} confirmed {invoice.provider === 'PAYSTACK' ? 'via Paystack' : 'at finalized commitment'}
                </div>
                {invoice.explorerTx ? (
                  <a href={invoice.explorerTx} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-[color:var(--relay-lilac)] hover:underline">
                    View settlement transaction <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
                <div className="text-xs text-secondary">Entitlements are live — the plan change is reflected across the app immediately.</div>
              </div>
            ) : null}

            {invoice.status === 'EXPIRED' ? (
              <SetupRequiredState title="Invoice expired" detail="This invoice passed its validity window unpaid. Create a new invoice — amounts never stay valid forever." />
            ) : null}
            {invoice.status === 'CANCELLED' ? (
              <SetupRequiredState title="Invoice cancelled" detail="This invoice was cancelled before payment. No funds were credited from it." />
            ) : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

// ─── Branded Paystack checkout ──────────────────────────────────────────────
// The invoice summary is ours; card entry stays inside Paystack's secure
// popup (PCI scope never touches this app). After the popup opens we poll the
// server-side verify endpoint until the charge is confirmed.
function CheckoutDialog({
  checkout,
  plans,
  onClose,
  onConfirmed,
}: {
  checkout: { invoice: Invoice; authorizationUrl: string } | null
  plans: BillingData['plans']
  onClose: () => void
  onConfirmed: (invoice: Invoice) => void
}) {
  const [waiting, setWaiting] = useState(false)
  const [attempts, setAttempts] = useState(0)
  const invoice = checkout?.invoice ?? null
  const plan = plans.find((p) => p.id === invoice?.plan)
  const accessCode = invoice?.accessCode ?? null

  useEffect(() => {
    if (!waiting || !invoice?.providerReference) return
    let alive = true
    let count = 0
    const timer = setInterval(async () => {
      if (!alive) return
      count += 1
      setAttempts(count)
      if (count > 40) {
        setWaiting(false)
        return
      }
      try {
        const res = await api<{ invoice: Invoice; pending?: boolean }>('/api/billing/paystack/verify', { json: { reference: invoice.providerReference } })
        if (alive && res.invoice.status === 'CONFIRMED') onConfirmed(res.invoice)
      } catch {
        // Gateway unreachable or invoice not settled yet: keep waiting.
      }
    }, 5000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [waiting, invoice?.providerReference])

  async function pay() {
    if (!accessCode) return
    try {
      await openPaystackPopup(accessCode)
      setWaiting(true)
      toast.info('Complete the payment in the Paystack window')
    } catch (err) {
      notifyError(err, 'Paystack checkout unavailable')
    }
  }

  return (
    <Dialog open={!!checkout} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-w-md overflow-hidden border-border bg-card p-0">
        <div className="h-1 w-full" style={{ background: 'var(--rail-gradient)' }} aria-hidden />
        <div className="p-5">
          <DialogHeader>
            <div className="flex items-center justify-between gap-2">
              <DialogTitle className="text-left">{invoice?.plan ?? 'Plan'} checkout</DialogTitle>
              <span className="rounded-full border border-[#B47AFF]/30 bg-[#B47AFF]/10 px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[color:var(--relay-lilac)]">
                Secure
              </span>
            </div>
            <DialogDescription className="text-left">
              Card, bank, USSD or transfer. Payment is confirmed on the server before any entitlement changes.
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 rounded-xl border border-border bg-background p-4">
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-[10px] uppercase tracking-wide text-dim">Total due</div>
                <div className="mt-0.5 font-mono text-3xl font-semibold tabular-nums">
                  {invoice?.amountUi} <span className="text-sm text-secondary">{invoice?.currency}</span>
                </div>
              </div>
              <div className="text-right text-[10px] leading-relaxed text-dim">
                <div>{invoice?.months ?? 1} month{(invoice?.months ?? 1) > 1 ? 's' : ''} · {invoice?.kind === 'UPGRADE' ? 'Upgrade' : 'Renewal'}</div>
                <div className="mt-1 font-mono">{invoice?.providerReference ? `${invoice.providerReference.slice(0, 16)}…` : ''}</div>
              </div>
            </div>
            {plan ? (
              <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-border pt-3 text-[11px] text-secondary">
                <span>{plan.seats} seats</span>
                <span>{plan.monthlyPayments.toLocaleString('en-US')} payments/mo</span>
                <span>{plan.apiKeys} API keys</span>
                <span>{plan.apiAccess ? 'Developer API included' : 'No developer API'}</span>
              </div>
            ) : null}
          </div>

          <div className="mt-4 space-y-2">
            <Button className="w-full bg-[#B47AFF] font-medium text-[#0A0612] hover:bg-[#B47AFF]/90" disabled={!accessCode || waiting} onClick={pay}>
              {waiting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-1.5 h-4 w-4" />}
              {waiting ? 'Waiting for payment…' : `Pay ${invoice?.amountUi ?? ''} ${invoice?.currency ?? ''} securely`}
            </Button>
            <Button variant="outline" className="w-full border-border" onClick={() => checkout && window.open(checkout.authorizationUrl, '_blank', 'noopener')}>
              <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Open hosted checkout instead
            </Button>
          </div>

          <div className="mt-3 flex items-center justify-center gap-1.5 text-center text-[10px] text-dim">
            <ShieldCheck className="h-3 w-3 shrink-0" /> Card details are entered on Paystack, never on AZIMARA RELAY.
          </div>

          {waiting ? (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-[#F2BB62]/25 bg-[#F2BB62]/5 px-3 py-2 text-[11px] text-[color:var(--relay-warning)]" role="status" aria-live="polite">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> Waiting for confirmation… checking the gateway every 5s ({attempts}/40)
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
