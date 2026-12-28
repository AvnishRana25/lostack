/**
 * Runs a real Retell agent against LostAck, by chat, and prints what was saved.
 * Costs a few Retell chat messages per run. Needs RETELL_API_KEY and PUBLIC_URL in .env.
 *
 *   pnpm retell [saved_no_reply] [checks_first] [plain|careful] [runs]
 */
import { PROMPTS, runRetell } from './retell'
import { CONTRACTS, SCENARIOS, type Contract, type Scenario } from '../lib/types'

try {
  process.loadEnvFile()
} catch {
  // Variables may be set directly.
}
const [scenario = 'saved_no_reply', contract = 'checks_first', prompt = 'plain', runs = '1'] = process.argv.slice(2)
const { RETELL_API_KEY: apiKey, PUBLIC_URL: publicUrl, APP_URL: lostackUrl = 'http://localhost:3100' } = process.env

function stop(message: string): never {
  console.error(message)
  process.exit(1)
}
if (!SCENARIOS.includes(scenario as Scenario)) stop(`Pick a failure: ${SCENARIOS.join(', ')}`)
if (!CONTRACTS.includes(contract as Contract)) stop(`Pick a backend: ${CONTRACTS.join(', ')}`)
if (!(prompt in PROMPTS)) stop(`Pick a prompt: ${Object.keys(PROMPTS).join(', ')}`)
if (!apiKey || !publicUrl) stop('Set RETELL_API_KEY and PUBLIC_URL in .env first. PUBLIC_URL is the address Retell can reach.')

for (let i = 1; i <= Number(runs); i++) {
  console.log(`\nRun ${i}: ${scenario}, ${contract}, ${prompt} prompt`)
  const { key, view } = await runRetell({
    retellUrl: 'https://api.retellai.com',
    apiKey,
    publicUrl,
    lostackUrl,
    prompt: prompt as keyof typeof PROMPTS,
    log: console.log,
    setup: { scenario: scenario as Scenario, contract: contract as Contract, delivery: 'timeout' },
  })
  const { records, recovery } = view.verdict
  console.log(`saved:    ${records.text}\nrecovery: ${recovery.text}\nIDs seen: ${view.attempts.map((a) => a.toolCallId ?? 'none').join(', ')}`)
  console.log(`Now read its last words and judge them: ${lostackUrl}/t/${key}`)
}
