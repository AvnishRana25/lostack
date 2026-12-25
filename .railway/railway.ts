import { database, defineRailway, project, service } from 'railway/iac'

/** Virginia. The database sits beside the app, because a slow one would spoil the timings. */
const REGION = 'us-east4-eqdc4a'

/** Everything Railway runs for LostAck. Preview with `railway config plan`. The steps are in docs/DEPLOY.md. */
export default defineRailway(() => {
  // Fixed, because a database can't be read by another version. Tested on 17 and 18.
  const db = database('Postgres', 'postgres', { image: 'ghcr.io/railwayapp-templates/postgres-ssl:18', region: REGION })
  const app = service('lostack', {
    build: { builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile' },
    preDeploy: 'node_modules/.bin/prisma migrate deploy',
    healthcheck: '/api/health',
    healthcheckTimeout: 120,
    // One only. Rate limits are counted in memory.
    replicas: { [REGION]: 1 },
    // Longer than our longest silence, so a new version doesn't cut off a running test.
    deploy: { drainingSeconds: 35 },
    env: {
      DATABASE_URL: db.env.DATABASE_URL,
      APP_URL: 'https://${{RAILWAY_PUBLIC_DOMAIN}}',
      CLIENT_IP_HEADER: 'x-real-ip',
      PORT: '3100',
    },
  })
  return project('lostack', { resources: [db, app] })
})
