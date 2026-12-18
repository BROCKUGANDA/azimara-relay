// Human-facing error catalog. API codes are NEVER changed — this module maps
// them to a support-friendly RLY-#### reference, a plain-language cause, a
// severity, a next action and the motion/haptic treatment for the error state.
// Unknown codes degrade to RLY-0000 with the server's own message.
import type { HapticEvent } from './motion'

export type RelaySeverity = 'info' | 'warning' | 'error' | 'critical'
export type RelayMotion = 'none' | 'pulse' | 'shake' | 'record-stop'

export type RelayErrorInfo = {
  code: string
  title: string
  message: string
  severity: RelaySeverity
  action?: string
  motion: RelayMotion
  haptic: HapticEvent
}

const e = (
  code: string,
  title: string,
  message: string,
  severity: RelaySeverity,
  action: string | undefined,
  motion: RelayMotion,
  haptic: HapticEvent,
): RelayErrorInfo => ({ code, title, message, severity, action, motion, haptic })

export const RELAY_ERRORS: Record<string, RelayErrorInfo> = {
  // Auth & session
  INVALID_CREDENTIALS: e('RLY-1001', 'Sign-in details not recognised', 'The email or password does not match an account.', 'warning', 'Check your details or reset your password.', 'shake', 'warning'),
  UNAUTHENTICATED: e('RLY-1002', 'Session required', 'Sign in to continue to this workspace.', 'info', 'Sign in and retry.', 'none', 'tap'),
  SESSION_EXPIRED: e('RLY-1003', 'Session expired', 'Your secure session has ended.', 'warning', 'Sign in again to continue.', 'pulse', 'warning'),
  MFA_REQUIRED: e('RLY-1004', 'Verification code required', 'Complete the second factor to continue.', 'info', 'Enter your authenticator code.', 'pulse', 'tap'),
  INVALID_MFA: e('RLY-1005', 'Invalid verification code', 'That code is incorrect or has expired.', 'warning', 'Generate a new code and retry.', 'shake', 'warning'),
  EMAIL_NOT_VERIFIED: e('RLY-1006', 'Email not verified', 'Verify your address before continuing.', 'info', 'Use the verification link we sent.', 'none', 'tap'),

  // Validation & limits
  VALIDATION_ERROR: e('RLY-2001', 'Check the highlighted fields', 'One or more fields are invalid.', 'warning', 'Correct the highlighted fields and retry.', 'shake', 'warning'),
  INVALID_INPUT: e('RLY-2002', 'Input could not be read', 'Some values are not in the expected format.', 'warning', 'Review the values and retry.', 'shake', 'warning'),
  INVALID_AMOUNT: e('RLY-2003', 'Invalid amount', 'Enter a positive amount with the correct decimal precision.', 'warning', 'Use the asset precision shown in the form.', 'shake', 'warning'),
  INVALID_DESTINATION: e('RLY-2004', 'Invalid Solana address', 'The destination is not a valid Solana public key.', 'warning', 'Paste the full address and retry.', 'shake', 'warning'),
  RATE_LIMITED: e('RLY-2005', 'Too many attempts', 'You have reached the request limit for this action.', 'warning', 'Wait a moment and retry.', 'pulse', 'warning'),

  // Authorization & tenancy
  FORBIDDEN: e('RLY-3001', 'Not permitted', 'Your role does not allow this action.', 'error', 'Ask an organization owner to change your role.', 'shake', 'blocked'),
  ORG_CONTEXT_MISSING: e('RLY-3002', 'Workspace not selected', 'Select an organization before continuing.', 'info', 'Choose a workspace from the switcher.', 'none', 'tap'),
  ORG_SUSPENDED: e('RLY-3003', 'Workspace suspended', 'This organization is suspended.', 'critical', 'Contact support for recovery.', 'record-stop', 'blocked'),

  // Payments & treasury
  WALLET_NOT_VERIFIED: e('RLY-4001', 'Wallet not verified', 'Prove ownership of the source wallet before creating payments.', 'warning', 'Open Wallets and complete the signature challenge.', 'pulse', 'warning'),
  DUPLICATE_PAYMENT: e('RLY-4002', 'Payment already exists', 'An identical payment is already in the pipeline.', 'info', 'Open the existing payment instead of resubmitting.', 'none', 'tap'),
  OPERATION_IN_FLIGHT: e('RLY-4003', 'Request in progress', 'An identical request is still being processed.', 'info', 'Wait a few seconds and retry.', 'pulse', 'tap'),
  INVALID_STATE: e('RLY-4004', 'Action not available', 'The payment is not in a state that allows this action.', 'warning', 'Refresh the payment status and retry.', 'shake', 'warning'),
  PROVIDER_SETUP_REQUIRED: e('RLY-4005', 'Execution rail not configured', 'Provider credentials are missing or use the wrong environment.', 'warning', 'Configure the integration in Settings before quoting.', 'pulse', 'warning'),
  SEPARATION_OF_DUTIES: e('RLY-4006', 'Independent approval required', 'The creator cannot approve a multi-approver payment.', 'error', 'Ask another authorised approver to review.', 'shake', 'blocked'),
  SIGNATURE_INVALID: e('RLY-4007', 'Ownership signature invalid', 'The signature did not verify against the wallet address.', 'warning', 'Sign the current challenge again.', 'shake', 'warning'),

  // Billing
  SIGNATURE_ALREADY_RECORDED: e('RLY-5001', 'Payment already recorded', 'This on-chain transfer has already been applied to an invoice.', 'info', 'Check Billing for the updated entitlement.', 'none', 'tap'),
  NO_MATCHING_PENDING_INVOICE: e('RLY-5002', 'No matching invoice', 'The transferred amount does not match a pending invoice.', 'warning', 'Pay the exact amount shown on your invoice.', 'shake', 'warning'),
  CUSTOM_QUOTE_REQUIRED: e('RLY-5003', 'Contract pricing required', 'Enterprise plans are priced by agreement.', 'info', 'Contact sales for a quote.', 'none', 'tap'),
  PLAN_DOWNGRADE_BLOCKED: e('RLY-5004', 'Usage exceeds target plan', 'Current usage is above the target plan limits.', 'warning', 'Reduce usage or contact support.', 'shake', 'warning'),

  // Resources & generic
  NOT_FOUND: e('RLY-9001', 'Not found', 'The requested record does not exist or is not visible to you.', 'info', 'Return to the list and retry.', 'none', 'tap'),
  CONFLICT: e('RLY-9002', 'Conflict', 'This record conflicts with an existing one.', 'warning', 'Refresh and review the current state.', 'shake', 'warning'),
  RATE_LIMIT_FALLBACK: e('RLY-9003', 'Shared limiter unavailable', 'Rate limiting has fallen back to this instance.', 'warning', 'Investigate the Redis connection.', 'pulse', 'warning'),
  INTERNAL_ERROR: e('RLY-9999', 'Unexpected error', 'Something went wrong on our side. Your session and data are unaffected.', 'critical', 'Retry, and contact support with the reference code if it persists.', 'record-stop', 'error'),
}

export const UNKNOWN_ERROR: RelayErrorInfo = e('RLY-0000', 'Something went wrong', 'The request could not be completed.', 'error', 'Retry or contact support with the reference code.', 'pulse', 'warning')

/** Resolve an API code to a human-facing catalog entry. */
export function resolveRelayError(code: string | undefined, fallbackMessage?: string): RelayErrorInfo {
  const found = code ? RELAY_ERRORS[code] : undefined
  if (found) return found
  return fallbackMessage
    ? { ...UNKNOWN_ERROR, message: fallbackMessage }
    : UNKNOWN_ERROR
}
