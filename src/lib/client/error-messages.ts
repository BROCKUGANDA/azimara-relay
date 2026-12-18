// Backwards-compatible helper. The full catalog (human-facing RLY-#### codes,
// severity, action, motion and haptics) lives in ./error-codes.
import { resolveRelayError } from './error-codes'

export { RELAY_ERRORS, resolveRelayError } from './error-codes'
export type { RelayErrorInfo, RelayMotion, RelaySeverity } from './error-codes'

export function resolveErrorMessage(code: string, fallback: string): string {
  return resolveRelayError(code, fallback).message
}
