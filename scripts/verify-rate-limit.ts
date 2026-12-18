// Rate-limit regression: local (no REDIS_URL) sliding window must allow up to
// `max` hits then reject with a retry delay. With REDIS_URL configured the same
// function uses an atomic Lua script on the shared sorted set instead.
delete process.env.REDIS_URL

const { rateLimit, clientIp } = await import('../src/lib/rate-limit')
let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log(`PASS: ${name}`) }
  else { fail++; console.log(`FAIL: ${name}${detail ? ' — ' + detail : ''}`) }
}

const key = `probe:${Date.now()}`
const a = await rateLimit(key, 2, 60_000)
const b = await rateLimit(key, 2, 60_000)
const c = await rateLimit(key, 2, 60_000)
check('first two hits allowed', a.allowed && b.allowed, JSON.stringify([a, b]))
check('third hit rejected', !c.allowed, JSON.stringify(c))
check('retry delay is positive', c.retryAfterSec > 0, String(c.retryAfterSec))

const req = new Request('http://localhost/', { headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' } })
check('client IP uses first forwarded hop', clientIp(req) === '203.0.113.7', clientIp(req))
check('missing IP header degrades honestly', clientIp(new Request('http://localhost/')) === 'unknown')

console.log(`\nRATE LIMIT RESULT: PASS=${pass} FAIL=${fail}`)
if (fail > 0) process.exit(1)
