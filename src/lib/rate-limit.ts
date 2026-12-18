// Sliding-window rate limiter. With REDIS_URL it uses a shared sorted set so
// every instance counts the same hits; without it the limiter is per-process
// (single-instance only, as documented in the operations runbook). A Redis
// failure degrades to the local limiter with a warning — never a silent fake.
import { randomUUID } from 'crypto'
import { getRedis } from './redis'

type Bucket = { hits: number[] }
const buckets = new Map<string, Bucket>()
let lastSweep = Date.now()

// Atomic Redis sliding window: prune, count, record, expire — all in one
// script so concurrent instances cannot race past the limit.
const REDIS_WINDOW = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local max = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count >= max then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retry = 1
  if oldest[2] then retry = math.max(1, math.ceil((tonumber(oldest[2]) + window - now) / 1000)) end
  return {0, retry}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window + 1000)
return {1, 0}
`

function sweep(now: number) {
  if (now - lastSweep < 60_000) return
  lastSweep = now
  for (const [key, bucket] of buckets) {
    bucket.hits = bucket.hits.filter((t) => now - t < 120_000)
    if (bucket.hits.length === 0) buckets.delete(key)
  }
}

function localRateLimit(key: string, max: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now()
  sweep(now)
  const bucket = buckets.get(key) ?? { hits: [] }
  bucket.hits = bucket.hits.filter((t) => now - t < windowMs)
  if (bucket.hits.length >= max) {
    const oldest = bucket.hits[0]
    buckets.set(key, bucket)
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)) }
  }
  bucket.hits.push(now)
  buckets.set(key, bucket)
  return { allowed: true, retryAfterSec: 0 }
}

export async function rateLimit(key: string, max: number, windowMs: number): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const redis = await getRedis()
  if (redis) {
    const now = Date.now()
    try {
      const result = await redis.eval(REDIS_WINDOW, 1, `relay:rl:${key}`, String(now), String(windowMs), String(max), `${now}:${randomUUID()}`) as [number, number]
      return { allowed: Number(result[0]) === 1, retryAfterSec: Number(result[1]) || 0 }
    } catch (err) {
      console.warn(JSON.stringify({ level: 'warn', msg: 'redis_rate_limit_fallback', detail: String(err).slice(0, 200) }))
    }
  }
  return localRateLimit(key, max, windowMs)
}

export function clientIp(request: Request): string {
  // Deploy behind Caddy (see Caddyfile): it overwrites X-Forwarded-For with the
  // real remote host. Never expose the app directly if clients can set headers.
  const fwd = request.headers.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0].trim()
  return request.headers.get('x-real-ip') ?? 'unknown'
}
