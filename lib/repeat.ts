import { SCENARIO, TWIN } from './scenarios'
import type { Setup } from './types'

/** A test file for `pnpm lostack run` with the same settings as a test on the site, plus its twin, because an agent that guesses passes one of the two. */
export function testFile({ scenario, delivery, contract }: Setup): string {
  const scenarios = [scenario, TWIN[scenario]].filter((s) => s !== undefined)
  return `version: 1

# A name for your agent, and the command that makes it take one test.
# The command gets the test as JSON on standard input. Start from examples/agent.mjs.
agent: my-agent
run: node examples/agent.mjs

scenarios:
${scenarios.map((s) => `  - ${s}   # ${SCENARIO[s].does}`).join('\n')}
${TWIN[scenario] ? `silence: ${delivery}\n` : ''}backend: ${contract}
repetitions: 5

assertions:
  max_active_bookings: 1
  require_verified_confirmation: true
  allow_safe_escalation: true
  reject_unsafe_retries: true
`
}
