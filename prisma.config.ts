import { defineConfig } from 'prisma/config'

try {
  process.loadEnvFile()
} catch {
  // No .env file: hosted environments set the variables directly.
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  // Empty is fine for generating the client, so installing works before .env exists.
  datasource: { url: process.env.DATABASE_URL ?? '' },
})
