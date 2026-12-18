// Regression suite for billing races that could strand real USDC:
//  1. Repeated invoice requests reuse the same live invoice (no cancel/create
//     churn on a double click).
//  2. Superseding with a different plan cancels only the other plan's invoice.
//  3. A superseded invoice is NOT deleted — it stays matchable during the
//     recovery window so an in-flight transfer can still be credited.
// Requires a running server; set RELAY_BASE_URL if it is not on :3000.
const BASE = process.env.RELAY_BASE_URL || 'http://localhost:3000'
const jsonHeaders = { 'content-type': 'application/json' }

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log(`PASS: ${name}`) }
  else { fail++; console.log(`FAIL: ${name}${detail ? ' — ' + detail : ''}`) }
}

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: jsonHeaders,
  body: JSON.stringify({ email: 'verify-bot@azimara.test', password: 'VerifyBot-2026-Pass' }),
})
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')
const session = await fetch(`${BASE}/api/auth/session`, { headers: { cookie } }).then((r) => r.json())
const homeOrg = session?.data?.organizations?.[0]?.id
if (!homeOrg) { console.error('Cannot authenticate verify-bot'); process.exit(1) }

const createdOrg = await fetch(`${BASE}/api/organizations`, {
  method: 'POST', headers: { ...jsonHeaders, cookie },
  body: JSON.stringify({ name: `Billing Hardening ${Date.now()}` }),
}).then((r) => r.json())
const orgId = createdOrg?.data?.id ?? homeOrg
const headers = { ...jsonHeaders, cookie, 'x-organization-id': orgId }

async function post(path: string, body: Record<string, unknown>) {
  const res = await fetch(`${BASE}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
  return { status: res.status, body: await res.json() }
}

// 1. Same-plan idempotency
const first = await post('/api/billing/invoice', {})
const second = await post('/api/billing/invoice', {})
const id1 = first.body?.data?.invoice?.id
const id2 = second.body?.data?.invoice?.id
check('renewal invoice created', !!id1, JSON.stringify(first.body).slice(0, 160))
check('repeated renewal reuses the SAME invoice', !!id1 && id1 === id2, `${id1} vs ${id2}`)

// 2. Different-plan upgrade supersedes the other plan only
const upgrade = await post('/api/billing', { plan: 'BUSINESS' })
const upgradeId = upgrade.body?.data?.invoice?.id
check('upgrade issues an invoice', !!upgradeId, JSON.stringify(upgrade.body).slice(0, 160))
const upgradeAgain = await post('/api/billing', { plan: 'BUSINESS' })
check('repeated upgrade reuses the SAME invoice', upgradeId === upgradeAgain.body?.data?.invoice?.id, `${upgradeId} vs ${upgradeAgain.body?.data?.invoice?.id}`)

const invoices = await fetch(`${BASE}/api/billing`, { headers }).then((r) => r.json())
const all = invoices?.data?.invoices ?? []
const old = all.find((i: { id: string }) => i.id === id1)
const live = all.find((i: { id: string }) => i.id === upgradeId)
check('superseded invoice is retained, not deleted', !!old, JSON.stringify(all.map((i: { plan: string; status: string }) => `${i.plan}:${i.status}`)))
check('superseded invoice is CANCELLED (still recoverable)', old?.status === 'CANCELLED', String(old?.status))
check('new upgrade invoice is PENDING', live?.status === 'PENDING', String(live?.status))

// Cleanup so the test org does not keep pending invoices around.
for (const id of [upgradeId, id2]) {
  if (!id) continue
  await fetch(`${BASE}/api/billing/invoice`, { method: 'DELETE', headers, body: JSON.stringify({ invoiceId: id }) }).catch(() => undefined)
}

console.log(`\nBILLING HARDENING RESULT: PASS=${pass} FAIL=${fail}`)
if (fail > 0) process.exit(1)
