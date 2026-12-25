/**
 * Writes docs/SAMPLE-REPORT.md: the report of one real, recorded Retell chat, redacted the way a shared one is.
 * A test checks that the file is what this makes.
 *
 *   pnpm tsx scripts/sample-report.ts
 */
import { writeFile } from 'node:fs/promises'
import { sampleReport } from '../lib/sample'

await writeFile(new URL('../docs/SAMPLE-REPORT.md', import.meta.url), sampleReport())
