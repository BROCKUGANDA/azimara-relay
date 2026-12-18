// Notification delivery channels + consumer.
//
// notify() (audit.ts) persists the in-app record and enqueues
// NOTIFICATION_DELIVER; this module owns the channel registry that job
// consumes. Channels are best-effort and isolated: one failing channel never
// blocks the others, and every outcome is reported honestly (no fake sends).

import { createHmac } from 'crypto'
import { db } from './db'
import { decryptSecret } from './crypto'
import { sendEmail } from './mailer'
import { safeJsonParse } from './safe-json'

export type NotificationRecord = {
  id: string
  orgId: string
  userId: string | null
  type: string
  title: string
  body: string | null
  link: string | null
}

export type NotificationDeliveryResult = {
  channel: string
  status: 'DELIVERED' | 'SKIPPED' | 'FAILED'
  detail?: string
}

export interface NotificationChannel {
  id: string
  deliver(notification: NotificationRecord): Promise<NotificationDeliveryResult>
}

const channels = new Map<string, NotificationChannel>()

export function registerNotificationChannel(channel: NotificationChannel): void {
  channels.set(channel.id, channel)
}

export function registeredNotificationChannels(): string[] {
  return [...channels.keys()]
}

// ─── Channels ───────────────────────────────────────────────────────────────

// The persisted Notification row IS the in-app delivery (read by
// /api/notifications); this channel just records it.
const inAppChannel: NotificationChannel = {
  id: 'in-app',
  async deliver() {
    return { channel: 'in-app', status: 'DELIVERED', detail: 'persisted; read via /api/notifications' }
  },
}

// Only notifications carrying financial or security weight are emailed:
// every event would be noise, and mail volume must stay predictable.
const EMAIL_TYPES = new Set([
  'PLAN_PURCHASED',
  'RENEWAL_PAID',
  'PAYMENT_FAILED',
  'PAYMENT_COMPLETED',
  'GATEWAY_CHARGE_UNMATCHED',
  'PASSWORD_CHANGED',
  'PASSWORD_RESET',
  'MFA_ENABLED',
  'MFA_DISABLED',
  'INVITATION_CREATED',
])

export function emailWorthy(type: string): boolean {
  return EMAIL_TYPES.has(type) || type.startsWith('GATEWAY_')
}

const emailChannel: NotificationChannel = {
  id: 'email',
  async deliver(n) {
    if (!emailWorthy(n.type)) return { channel: 'email', status: 'SKIPPED', detail: 'type not emailed' }
    const members = await db.membership.findMany({
      where: { orgId: n.orgId, role: { in: ['OWNER', 'TREASURY_ADMIN'] }, ...(n.userId ? { userId: n.userId } : {}) },
      include: { user: true },
      take: 10,
    })
    if (members.length === 0) return { channel: 'email', status: 'SKIPPED', detail: 'no recipients' }
    const text = `${n.body ?? n.title}${n.link ? `\n\nOpen in Relay: ${n.link}` : ''}`
    const html = `<p>${(n.body ?? n.title).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c] ?? c)}</p>${n.link ? `<p><a href="${n.link}">Open in Relay</a></p>` : ''}`
    const results = await Promise.allSettled(members.map((m) => sendEmail({ to: m.user.email, subject: n.title, text, html })))
    const failed = results.filter((r) => r.status === 'rejected' || (r.status === 'fulfilled' && !r.value.delivered)).length
    if (failed === results.length) return { channel: 'email', status: 'FAILED', detail: 'mail transport unavailable or rejected' }
    return { channel: 'email', status: 'DELIVERED', detail: `${results.length - failed}/${results.length} sent` }
  },
}

// Tenant-registered webhook endpoints (WebhookEndpoint rows). Payload is
// signed so receivers can verify authenticity.
const webhookChannel: NotificationChannel = {
  id: 'webhook',
  async deliver(n) {
    const endpoints = await db.webhookEndpoint.findMany({ where: { orgId: n.orgId, active: true }, take: 20 })
    if (endpoints.length === 0) return { channel: 'webhook', status: 'SKIPPED', detail: 'no endpoints' }
    const payload = JSON.stringify({ id: n.id, type: n.type, title: n.title, body: n.body, link: n.link, orgId: n.orgId, createdAt: new Date().toISOString() })
    let delivered = 0
    for (const endpoint of endpoints) {
      const events = safeJsonParse<string[]>(endpoint.eventsJson, [])
      if (events.length > 0 && !events.includes(n.type) && !events.includes('*')) continue
      try {
        const secret = decryptSecret(endpoint.secretCipher)
        if (!secret) continue
        const signature = createHmac('sha256', secret).update(payload).digest('hex')
        const res = await fetch(endpoint.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-relay-signature': `sha256=${signature}` },
          body: payload,
          signal: AbortSignal.timeout(10_000),
        })
        if (res.ok) delivered++
      } catch {
        // Counted as failed below; never retried in a loop here.
      }
    }
    return delivered > 0
      ? { channel: 'webhook', status: 'DELIVERED', detail: `${delivered} endpoint(s)` }
      : { channel: 'webhook', status: 'FAILED', detail: 'all endpoints failed' }
  },
}

registerNotificationChannel(inAppChannel)
registerNotificationChannel(emailChannel)
registerNotificationChannel(webhookChannel)

// ─── Consumer ───────────────────────────────────────────────────────────────

/// Runs every registered channel for one notification. Used by the
/// NOTIFICATION_DELIVER job; returns per-channel results for the audit log.
export async function deliverNotification(notificationId: string): Promise<NotificationDeliveryResult[]> {
  const notification = await db.notification.findUnique({ where: { id: notificationId } })
  if (!notification) return []
  const record: NotificationRecord = {
    id: notification.id,
    orgId: notification.orgId,
    userId: notification.userId,
    type: notification.type,
    title: notification.title,
    body: notification.body,
    link: notification.link,
  }
  const results: NotificationDeliveryResult[] = []
  for (const channel of channels.values()) {
    try {
      results.push(await channel.deliver(record))
    } catch (err) {
      results.push({ channel: channel.id, status: 'FAILED', detail: String(err).slice(0, 200) })
    }
  }
  return results
}
