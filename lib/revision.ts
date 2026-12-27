import { REPO } from './links'

/** The commit this was built from, put in by next.config.ts. Null when it isn't known, which is better than a guess. */
export const COMMIT = /^[0-9a-f]{40}$/.test(process.env.LOSTACK_COMMIT ?? '') ? process.env.LOSTACK_COMMIT! : null
export const COMMIT_URL = COMMIT && `${REPO}/commit/${COMMIT}`
