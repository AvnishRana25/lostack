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
    coverage: {
      include: ['lib/**/*.ts'],
      exclude: ['lib/generated/**'],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
})
