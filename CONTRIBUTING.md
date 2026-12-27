# Contributing

The most useful thing you can send is a report where LostAck was **wrong**. [Open an issue](https://github.com/AvnishRana25/lostack/issues) with the result code, or the JSON download.

## Set up
Node 22 or newer, pnpm and Docker. No secrets are needed, and nothing leaves your machine.
```bash
cp .env.example .env && pnpm install --frozen-lockfile && pnpm db:up && pnpm db:migrate && pnpm dev
```
Read [how it works](docs/ARCHITECTURE.md) and [why](docs/TRADE-OFFS.md) before changing a rule.

## Before a pull request
| You changed | Run |
|---|---|
| Anything | `pnpm check` |
| A page, a route or the command | `pnpm test:e2e` |
| `lib/verify.ts`, `lib/evidence.ts` or `lib/claim/` | `pnpm evidence:break tests/unit`, then `pnpm tsx scripts/rejudge.ts` |
| How words are read | `pnpm evidence:claims`. Say in the fixtures' README if you learned from a set |
| The database | `pnpm prisma migrate dev --name what-changed`, then `pnpm db:drift`. Only add things, so that the running version keeps working |

- **A fault gets a failing test first,** and an entry in `scripts/evidence/break.ts` that puts it back.
- **If the same evidence could get another verdict,** raise `VERIFIER_VERSION`. Result codes never change their meaning.
- **Don't change a test to make it pass** unless the test is wrong, and then say why.
- Commits: `fix: what was wrong, in words`, or `feat`, `docs`, `test`, `perf`, `chore`. One subject each.

## Releases
Versions follow what a user notices: the last number for fixes, the middle one for new behaviour or new rules.
1. Raise the version in `package.json`, and write `CHANGELOG.md`.
2. `pnpm record` against a local build, so that the home page shows today's rules.
3. Follow [the checklist](docs/DEPLOY.md). Then `pnpm smoke <address> --commit $(git rev-parse HEAD)`.

## Moving to `main`
The default branch is still called `feat/v1`, from the first days. Nothing depends on the name except the places below, so moving is one sitting. **Only the owner can do it.**

1. On GitHub: Settings → General → Default branch → rename `feat/v1` to `main`. GitHub moves open pull requests, and sends old links to the new name.
2. In your copy: `git branch -m feat/v1 main && git fetch origin && git branch -u origin/main main && git remote set-head origin -a`
3. Change `BRANCH` in `lib/links.ts`, and the branch names in `docs/DEPLOY.md`. CI already runs on both names.
4. Release, because the live site links to the old name until then. The links keep working in between.

Railway deploys from a folder and not from a branch, so nothing changes there. To go back, rename it again.
