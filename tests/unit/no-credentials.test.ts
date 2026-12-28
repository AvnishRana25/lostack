import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

/** No credential belongs in this repository, not even a throwaway one. Settings come from `.env`, which Git ignores, or from the host. */
const SHAPES: Record<string, RegExp> = {
  'a password in an address': /:\/\/[^/\s"'`@:$]+:[^/\s"'`@$]+@/,
  'a Retell key': /\bkey_(?!reused\b)[A-Za-z0-9]{4,}/,
  'an OpenAI or Anthropic key': /\bsk-[A-Za-z0-9_-]{8,}/,
  'a GitHub token': /\b(gh[pousr]_|github_pat_)[A-Za-z0-9_]{10,}/,
  'an AWS key': /\bAKIA[0-9A-Z]{12,}/,
  'a signed token': /\beyJ[A-Za-z0-9_-]{15,}/,
  'a private key': /BEGIN [A-Z ]*PRIVATE KEY/,
}
const VALUE = 'a password, secret or key with a value'
const NAMED = String.raw`(PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY)["']?[ \t]*[:=][ \t]*`
/** In code, `API_KEY: name` only gives a variable another name, and a value has quotes. In settings files a value needs none. */
const IN_CODE = new RegExp(`${NAMED}["'\`][^"'\`$]{3,}`)
const IN_SETTINGS = new RegExp(`${NAMED}["']?[A-Za-z0-9_+/-]{3,}`)
const isCode = (file: string) => /\.(ts|tsx|mjs|js)$/.test(file)

const findIn = (text: string, file = '') => [
  ...Object.entries(SHAPES).flatMap(([name, shape]) => (shape.test(text) ? [name] : [])),
  ...((isCode(file) ? IN_CODE : IN_SETTINGS).test(text) ? [VALUE] : []),
]

test('no file that Git tracks holds a credential', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter((f) => f && f !== 'pnpm-lock.yaml')
  expect(files.length).toBeGreaterThan(100)
  const found = files.flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .flatMap((line, i) => findIn(line, file).map((what) => `${file}:${i + 1} ${what}`)),
  )
  expect(found).toEqual([])
})

/** Put together from pieces, so that this file doesn't trip its own test. */
test.each<[string, string, string?]>([
  ['a password in an address', ['postgresql://someone', 'hunter2@db.example/x'].join(':')],
  [VALUE, ['      POSTGRES_PASSWORD', ' lostack'].join(':'), 'docker-compose.yml'],
  [VALUE, ['RETELL_API_KEY', '"abc123"'].join('='), '.env.example'],
  [VALUE, ['const API_KEY ', " 'abc123'"].join('='), 'lib/x.ts'],
  ['a Retell key', ['key', '1234abcd'].join('_')],
  ['an OpenAI or Anthropic key', ['sk', 'ant-api03-abcdef'].join('-')],
  ['a GitHub token', ['ghp', 'abcdefghijkl'].join('_')],
  ['a private key', ['-----BEGIN RSA', 'PRIVATE KEY-----'].join(' ')],
])('it would notice %s', (what, text, file) => expect(findIn(text, file)).toContain(what))

test('it lets empty settings and ordinary code through', () => {
  for (const line of [
    'RETELL_API_KEY=""',
    'postgresql://lostack@localhost:55432/lostack',
    "error: 'key_reused'",
    'const apiKey = process.env.RETELL_API_KEY',
    'http://localhost:3100/@x',
  ])
    expect(findIn(line)).toEqual([])
  expect(findIn('const { RETELL_API_KEY: retell } = process.env', 'cli/main.ts')).toEqual([])
})
