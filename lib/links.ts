/** Places outside this site that several pages point to. */
export const REPO = 'https://github.com/AvnishRana25/lostack'
/** The branch that visitors are sent to. How to move to `main` is in CONTRIBUTING.md. */
const BRANCH = 'feat/v1'
export const source = (path: string) => `${REPO}/blob/${BRANCH}/${path}`
export const GUIDE = source('docs/GUIDE.md')
export const ARCHITECTURE = source('docs/ARCHITECTURE.md')
