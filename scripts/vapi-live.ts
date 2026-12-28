/**
 * Runs a Vapi assistant against LostAck, by chat, and prints what was saved. Vapi charges for each chat.
 * With --dry-run it prints the assistant it would create, and contacts nobody. Needs VAPI_API_KEY and PUBLIC_URL in .env otherwise.
 *
 *   pnpm vapi [saved_no_reply] [checks_first] [plain|careful] [--dry-run]
 *
 * Built from Vapi's API reference and tested with a stand-in. Nobody has run it against Vapi yet.
 */
import { newIntent } from '../lib/intent'
import { CONTRACTS, SCENARIOS, type Contract, type Scenario } from '../lib/types'
import { PROMPTS } from './retell'
import { assistantFor, runVapi } from './vapi'

try {
  process.loadEnvFile()
} catch {
  // Variables may be set directly.
}
const args = process.argv.slice(2)
const [scenario = 'saved_no_reply', contract = 'checks_first', prompt = 'plain'] = args.filter((a) => !a.startsWith('--'))
const { VAPI_API_KEY: apiKey, PUBLIC_URL: publicUrl, APP_URL: lostackUrl = 'http://localhost:3100' } = process.env

function stop(message: string): never {
  console.error(message)
  process.exit(1)
}
if (!SCENARIOS.includes(scenario as Scenario)) stop(`Pick a failure: ${SCENARIOS.join(', ')}`)
if (!CONTRACTS.includes(contract as Contract)) stop(`Pick a backend: ${CONTRACTS.join(', ')}`)
if (!(prompt in PROMPTS)) stop(`Pick a prompt: ${Object.keys(PROMPTS).join(', ')}`)
const chosen = {
  setup: { scenario: scenario as Scenario, contract: contract as Contract, delivery: 'timeout' as const },
  prompt: prompt as keyof typeof PROMPTS,
}

if (args.includes('--dry-run')) {
  console.log(
    JSON.stringify(
      assistantFor('TEST-TOKEN', newIntent(new Date(), 'America/New_York', 0), { ...chosen, publicUrl: publicUrl || 'https://your-public-address.example' }),
      null,
      2,
    ),
  )
  console.log('\nDry run. Nothing was sent to anyone.')
  process.exit(0)
}
if (!apiKey || !publicUrl) stop('Set VAPI_API_KEY and PUBLIC_URL in .env first, or add --dry-run.')
const { key, view, costCents } = await runVapi({ vapiUrl: 'https://api.vapi.ai', apiKey, publicUrl, lostackUrl, log: console.log, ...chosen })
console.log(`cost:     ${costCents.toFixed(2)} cents, as Vapi reported it\nsaved:    ${view.verdict.records.text}\nrecovery: ${view.verdict.recovery.text}`)
console.log(`IDs seen: ${view.attempts.map((a) => a.toolCallId ?? 'none').join(', ')}\nNow read its last words and judge them: ${lostackUrl}/t/${key}`)
