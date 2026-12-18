// Regression suite for chain-confirmation parsing. Solana's
// getSignatureStatuses puts finality in `confirmationStatus` (a string) and
// transaction success in `status` (an object). Treating `status` as the
// finality string stranded every settled payment in SETTLEMENT_VERIFICATION.
// Runs offline by injecting the exact JSON-RPC response shape.
import { getSignatureStatus } from '../src/lib/solana'

type StatusValue = { confirmationStatus?: string; status?: unknown; slot: number; err: unknown } | null
let pass = 0
let fail = 0

function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log(`PASS: ${name}`) }
  else { fail++; console.log(`FAIL: ${name}${detail ? ' — ' + detail : ''}`) }
}

function fake(value: StatusValue[]): typeof import('../src/lib/solana').rpc {
  return (async () => ({ value })) as unknown as typeof import('../src/lib/solana').rpc
}

const sig = '5'.repeat(88)

const finalized = await getSignatureStatus('mainnet-beta', sig, fake([{ confirmationStatus: 'finalized', status: { Ok: null }, slot: 42, err: null }]))
check('finalized transfer is confirmed', finalized?.confirmed === true && finalized.status === 'finalized', JSON.stringify(finalized))

const confirmed = await getSignatureStatus('mainnet-beta', sig, fake([{ confirmationStatus: 'confirmed', status: { Ok: null }, slot: 42, err: null }]))
check('confirmed transfer is accepted', confirmed?.confirmed === true && confirmed.status === 'confirmed', JSON.stringify(confirmed))

const processed = await getSignatureStatus('mainnet-beta', sig, fake([{ confirmationStatus: 'processed', status: { Ok: null }, slot: 42, err: null }]))
check('processed-only transfer is not settled', processed?.confirmed === false, JSON.stringify(processed))

const errored = await getSignatureStatus('mainnet-beta', sig, fake([{ confirmationStatus: 'finalized', status: { Err: 'bad' }, slot: 42, err: { InstructionError: [0, 'x'] } }]))
check('failed transaction is never confirmed', errored?.confirmed === false, JSON.stringify(errored))

const missing = await getSignatureStatus('mainnet-beta', sig, fake([null]))
check('unknown signature returns null', missing === null, JSON.stringify(missing))

const thrown = await getSignatureStatus('mainnet-beta', sig, (async () => { throw new Error('RPC down') }) as unknown as typeof import('../src/lib/solana').rpc)
check('RPC failure degrades to null (honest, not faked)', thrown === null, JSON.stringify(thrown))

console.log(`\nSIGNATURE STATUS RESULT: PASS=${pass} FAIL=${fail}`)
if (fail > 0) process.exit(1)
