# Relay error codes (RLY-####)

Human-facing reference codes for support conversations. These are **display
labels only** — API responses keep their existing `error.code` values unchanged.
The mapping lives in `src/lib/client/error-codes.ts`, is resolved by
`notifyError()` for toasts and by `RelayErrorNotice` for inline states, and is
safe to change without breaking clients.

An unknown code degrades to `RLY-0000` while preserving the server's message.

| Range | Domain |
|---|---|
| RLY-1xxx | Authentication, sessions, MFA |
| RLY-2xxx | Validation, amounts, rate limits |
| RLY-3xxx | Authorization, workspace context |
| RLY-4xxx | Payments, wallets, approvals, execution rail |
| RLY-5xxx | Billing, invoices, entitlements |
| RLY-9xxx | Resources, fallback and unexpected errors |

## Common codes

| Display code | API code | Meaning | Next action |
|---|---|---|---|
| RLY-1001 | `INVALID_CREDENTIALS` | Sign-in details not recognised | Check details or reset password |
| RLY-1003 | `SESSION_EXPIRED` | Session expired | Sign in again |
| RLY-1004 | `MFA_REQUIRED` | Verification code required | Enter authenticator code |
| RLY-2001 | `VALIDATION_ERROR` | Check the highlighted fields | Correct fields and retry |
| RLY-2005 | `RATE_LIMITED` | Too many attempts | Wait and retry |
| RLY-3001 | `FORBIDDEN` | Role does not permit the action | Ask an owner to change your role |
| RLY-4001 | `WALLET_NOT_VERIFIED` | Source wallet not verified | Complete the signature challenge |
| RLY-4002 | `DUPLICATE_PAYMENT` | Identical payment already exists | Open the existing payment |
| RLY-4003 | `OPERATION_IN_FLIGHT` | Identical request in progress | Wait a few seconds and retry |
| RLY-4005 | `PROVIDER_SETUP_REQUIRED` | Execution rail not configured | Configure the integration |
| RLY-4006 | `SEPARATION_OF_DUTIES` | Independent approval required | Ask another approver |
| RLY-5001 | `SIGNATURE_ALREADY_RECORDED` | Transfer already credited | Check Billing |
| RLY-5002 | `NO_MATCHING_PENDING_INVOICE` | Amount does not match an invoice | Pay the exact invoiced amount |
| RLY-9999 | `INTERNAL_ERROR` | Unexpected error | Retry; quote the reference to support |

## Motion and haptics contract

Each catalog entry declares a severity, a next action, a motion treatment
(`none`, `pulse`, `shake`, `record-stop`) and a semantic haptic. All are gated by
the user's motion/haptics preferences and by OS reduced-motion. Error motion is
short and never loops; a textual status is always present alongside any motion.
