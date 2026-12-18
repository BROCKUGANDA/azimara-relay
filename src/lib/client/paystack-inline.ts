'use client'

// Paystack InlineJS bridge: opens the secure Paystack popup for a transaction
// already initialized server-side (resumeTransaction with the access code).
// The script is loaded on demand so the public site never pays for it.

const SCRIPT_URL = 'https://js.paystack.co/v1/inline.js'

type PaystackPopInstance = { resumeTransaction(accessCode: string): void }
type PaystackPopCtor = new () => PaystackPopInstance

declare global {
  interface Window {
    PaystackPop?: PaystackPopCtor
  }
}

let loader: Promise<void> | null = null

export function loadPaystackInline(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Paystack Inline is browser-only'))
  if (window.PaystackPop) return Promise.resolve()
  if (!loader) {
    loader = new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_URL}"]`)
      if (existing) {
        existing.addEventListener('load', () => resolve())
        existing.addEventListener('error', () => reject(new Error('Could not load Paystack checkout')))
        return
      }
      const script = document.createElement('script')
      script.src = SCRIPT_URL
      script.async = true
      script.addEventListener('load', () => resolve())
      script.addEventListener('error', () => {
        loader = null
        reject(new Error('Could not load Paystack checkout'))
      })
      document.head.appendChild(script)
    })
  }
  return loader
}

/// Opens the Paystack popup for a server-initialized transaction. The popup
/// hosts the card/bank/transfer forms on Paystack's PCI-compliant page; this
/// app never sees card data. Settlement is confirmed server-side afterwards.
export async function openPaystackPopup(accessCode: string): Promise<void> {
  await loadPaystackInline()
  if (!window.PaystackPop) throw new Error('Paystack checkout unavailable')
  new window.PaystackPop().resumeTransaction(accessCode)
}
