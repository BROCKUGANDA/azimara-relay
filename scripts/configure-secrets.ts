// Writes deployment configuration values to the gitignored .env file.
// Invoked by the private secret card; prints KEY NAMES ONLY, never values.
// Existing values are replaced in place; empty values are left untouched.
import { readFileSync, writeFileSync } from 'fs'

const names = [
  'NEXT_PUBLIC_SITE_URL',
  'MULTIHOPPER_API_KEY',
  'MULTIHOPPER_WEBHOOK_SECRET',
  'REDIS_URL',
] as const

const path = '.env'
let lines = readFileSync(path, 'utf8').split(/\r?\n/)
const written: string[] = []

for (const name of names) {
  const value = (process.env[name] ?? '').trim()
  if (!value) continue
  const idx = lines.findIndex((l) => l.startsWith(`${name}=`))
  const line = `${name}=${value}`
  if (idx >= 0) lines[idx] = line
  else lines.push(line)
  written.push(name)
}

writeFileSync(path, `${lines.join('\n')}\n`, { mode: 0o600 })
console.log(`CONFIGURED ${written.length} value(s): ${written.join(', ') || 'none'}`)
