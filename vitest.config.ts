import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

try {
  process.loadEnvFile()
} catch {
  // CI sets the variables directly.
}

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/db/**/*.test.ts'],
    // Most of the time is spent waiting for real timeouts, so tests in a file overlap.
    sequence: { concurrent: true },
    testTimeout: 15_000,
    // Each database test file is like a whole server, with up to 30 connections, and Postgres allows 100.
    maxWorkers: 3,
    coverage: {
      include: ['lib/**/*.ts', 'cli/**/*.ts'],
      // The command's entry point is tested as a real process, in tests/e2e/cli.spec.ts.
      exclude: ['lib/generated/**', 'cli/main.ts'],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
})
