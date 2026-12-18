'use client'

// Single funnel for user-visible failures. Resolves the API code to the
// human-facing RLY-#### catalog entry, fires the matching haptic, and renders a
// consistent toast with code + next action. Never echoes raw API codes alone.
import { toast } from 'sonner'
import { resolveRelayError } from './error-codes'
import { haptic } from './motion'
import { ApiClientError } from './api'

export function notifyError(err: unknown, fallback = 'Request failed') {
  const code = err instanceof ApiClientError ? err.code : undefined
  const serverMessage = err instanceof Error ? err.message : fallback
  const info = resolveRelayError(code, serverMessage)
  haptic(info.haptic)
  toast.error(info.message, {
    description: info.action ? `${info.code} · ${info.action}` : info.code,
  })
  return info
}
