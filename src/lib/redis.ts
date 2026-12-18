// Optional shared store for multi-instance rate limiting. Import is server-only
// and lazy so deployments without REDIS_URL never load or connect to ioredis.
// A failed connection degrades to the in-process limiter with a loud warning —
// never a silent fake "shared" state.
import type Redis from 'ioredis'

let cached: Redis | null | undefined

export async function getRedis(): Promise<Redis | null> {
  if (cached !== undefined) return cached
  const url = process.env.REDIS_URL
  if (!url) {
    cached = null
    return null
  }
  try {
    const { default: RedisClient } = await import('ioredis')
    const client = new RedisClient(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,
      connectTimeout: 2000,
    })
    await client.connect()
    cached = client
    client.on('error', (err: Error) => {
      console.warn(JSON.stringify({ level: 'warn', msg: 'redis_error', detail: String(err).slice(0, 200) }))
    })
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', msg: 'redis_unavailable_fallback_local', detail: String(err).slice(0, 200) }))
    cached = null
  }
  return cached
}

export function hasSharedStore(): boolean {
  return cached != null
}
