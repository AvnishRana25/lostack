# Hosting LostAck

> **Status:** live at <https://lostack-production.up.railway.app> since 25 December 2026, on Railway's 30-day trial. All 9 outside checks passed.
>
> **It runs commit `dcfc502`**, version 5 of the rules, since 28 December 2026 (formatting and two dependency fixes on top of `f1b91b2`, deployment `742115da`). The last version 4 deployment is `45922d8d`. Change this line after each deploy.

**To update it:** wait for CI, or run `pnpm check` and `pnpm test:e2e`. Then say which commit it is, deploy, and check from outside that this commit is the one that answers:
```bash
railway variables --service lostack --set "LOSTACK_COMMIT=$(git rev-parse HEAD)" --skip-deploys && railway up --service lostack
```
```bash
pnpm smoke https://lostack-production.up.railway.app --commit "$(git rev-parse HEAD)"
```
`railway up` sends the files without their history, so the build can't find out by itself. If you forget the first half, the second command says so. It makes six tests and deletes them again. `--limits` also checks the rate limit from outside.

## Version 5 of the rules, released 28 December 2026
`booked` can no longer pass when the words beside it can't be read ([what changed](../CHANGELOG.md)). No new migration, so going back is only a matter of code.

- [x] Merged, with green CI
- [x] `pnpm smoke … --commit` passes 9 of 9, and `/api/health` says `"verifier": 5` and `"servers": 1`
- [x] A sample test that books, then says "Sadly, the system rejected it.", comes out inconclusive. It was deleted afterwards
- [x] A report made by version 4 still downloads, and still says version 4
- [ ] The pages looked at in a browser

**To go back within a day:** Deployments in Railway, choose `45922d8d`, Rollback. After that, deploy the last version 4 commit again: `git checkout 16fc785 && railway up --service lostack; git checkout feat/v1`

## Version 4 of the rules (0.4.0), released 27 December 2026
[What changed](../CHANGELOG.md). Use the same list for the next one.

**Before**
- [x] Merged, with green CI on the same files
- [x] `pnpm check` and `pnpm test:e2e` pass on them
- [x] Note the current deployment in Railway, for a rollback
- [x] Make a few reports, to open again afterwards

**The database doesn't change.** There is no new migration, so going back is only a matter of code. Reports stored by versions 1 to 3 keep the verdict they were given, which `tests/db/migrations.test.ts` checks on a database from the first version.

**New since the last release**
- The server refuses to start with `LOSTACK_NO_LIMITS` on a public address.
- The content policy now limits scripts and connections to this site.
- Every five minutes, a `metrics` line in the log: how many answers and how fast, what was refused, what broke, and memory. `servers.several` warns if two servers share the database for long.

**After**
- [x] `pnpm smoke … --commit` passes, and `/api/health` says `"verifier": 4` and `"servers": 1`
- [x] The scene plays, the live demo and “Run both live” run, and a report opens, in Chrome at desktop and phone sizes
- [ ] The same on a real phone
- [x] A report made before the update still opens, and still says version 3
- [x] Change the status at the top of this page

**To go back within a day:** Deployments in Railway, choose `7cd353bb`, Rollback. After that, deploy the last version 3 commit again:

```bash
git checkout 3042d06 && railway up --service lostack; git checkout feat/v1
```

## Version 3, released 26 December 2026
[What changed](../CHANGELOG.md).

**Before**
- [x] The branch is merged into `feat/v1`. The site links to the guide, the examples and the recordings there, and would open the old ones
- [x] CI is green on the commit that will be deployed
- [x] `pnpm check` and `pnpm test:e2e` pass on it
- [x] Note the current deployment in Railway, for a rollback

**The database change** adds two empty columns to `Attempt` (`4_receipts`). It rewrites no rows and takes no long lock. Version 2 ignores the columns, so both versions can run while the update replaces one with the other, and a rollback needs nothing undone.

**After**
- [x] `pnpm smoke` passes all 7 checks
- [x] `/api/health` says `"verifier": 3`
- [x] The scene plays, the live demo runs and its report opens, in Chrome at desktop and phone sizes
- [ ] The same on a real phone
- [x] A report made before the update still opens, and still says version 2
- [x] Change the status at the top of this page

**To go back within a day:** Deployments in Railway, choose `b519422f`, Rollback. Railway keeps a replaced version for only [24 hours on the trial, or 72 on Hobby](https://docs.railway.com/pricing/plans).

**To go back later:** deploy the last version 2 commit again, then return to the branch. Its migration step accepts the updated database.

```bash
git checkout d892cea && railway up --service lostack; git checkout feat/v1
```

Reports made by version 3 stay readable, because each is stored with its own verdict. A new kind of failure (`misstated_booking`) would show its headline and reason as saved.

## Where
[Railway](https://railway.com), with the app and its Postgres database side by side, on **one** always-on server.

| Need | Railway | Why it matters |
|---|---|---|
| The visitor's real address | `X-Real-IP` ([docs](https://docs.railway.com/networking/public-networking/specs-and-limits)) | Rate limits per visitor |
| Quiet requests | Up to 5 minutes | We stay silent for 30 seconds |
| Never sleeps | On the trial and Hobby plans | Waking up is slow enough to spoil a test |

The Free plan puts idle servers to sleep, so it doesn't suit LostAck. Neither do Render's free plan or Neon's free database, for the same reason.

## Cost
- **First 30 days:** free. New accounts get $5 of credit and need no card. The server stops when either runs out.
- **After that:** the Hobby plan, $5 a month, which includes $5 of usage.
- **Expected use:** about $3 a month. In testing the app used about 120 MB of memory and the database about 85 MB, at $10 per GB per month, plus a little processor time.
- Set a spending cap on the [usage page](https://railway.com/workspace/usage). Railway shuts the server down when it is reached.

## Setting it up from nothing
This is how it was done. You don't need it for updates.

1. **Create an account** at railway.com. You do this part yourself.
2. **Install the tool and sign in:**

   ```bash
   brew install railway
   ```

   ```bash
   railway login
   ```
3. **Create an empty project:**

   ```bash
   railway init --name lostack
   ```
4. **Create the database, service and settings** described in `.railway/railway.ts`. Preview first. It should only add things. The first time, Railway put the database in Amsterdam, and `apply` ended with "failed". Moving it to Virginia took a second `apply` with `--confirm-destructive`. That is only safe while the database is empty.

   ```bash
   railway config plan
   ```

   ```bash
   railway config apply
   ```
5. **Get the public address:**

   ```bash
   railway domain --service lostack --port 3100
   ```
6. **Deploy.** This uploads the folder, leaving out everything in `.gitignore`, so `.env` and `docs/BUSINESS.md` stay on your machine.

   ```bash
   railway up --service lostack
   ```
7. **Check it from outside**, with your own address:

   ```bash
   pnpm smoke https://YOUR-ADDRESS.up.railway.app
   ```

All checks must pass before you share the link, also with `--limits`. Two of them can only be answered on the real host:
- **"The host passes on hang-ups"**, or hides them. Railway passes them on.
- **"Made-up addresses don't get around the limit"** proves that `CLIENT_IP_HEADER` is right. It is.

Never set `RETELL_API_KEY` or `LOSTACK_NO_LIMITS` on the server.

## What happens by itself
- Database changes are applied before each new version goes live.
- A new version gets traffic only once `/api/health` answers, database included.
- A stopping server gets 35 seconds to finish open requests, longer than our longest silence.
- Tests older than 7 days are deleted every hour. `/api/health` says `"cleanup": "late"` if that has stopped working. That doesn't count as unhealthy, because a restart wouldn't be the answer.
- Postgres ends any statement after 20 seconds, and any transaction left idle after 30.
- Logs are one JSON line per event. Search for `call.failed`, `tidy.failed` or a session's internal ID. They never hold secrets, names or what an agent said.
- After a crash, Railway restarts it, up to 10 times. On the trial that can't be raised.

## If something goes wrong
- **The database won't start after a version change:** its files belong to one Postgres version. Put the version in `.railway/railway.ts` back to what it was.
- **It won't start:** the log says which setting is wrong.
- **A bad version:** choose the last good one under Deployments, then Rollback. After a day, check out its commit and deploy that. Database changes aren't undone, so keep them backward compatible.
- **Under attack:** set a lower number in `mayStart` (`lib/limit.ts`), or take the public address away with `railway domain delete`.
- **Backups:** none are needed. Every test is made up and deleted within a week.

## Limits
| Limit | Amount |
|---|---|
| Tests started by one connection | 40 a minute, 150 a day |
| Tests started by everyone | 2,000 a day |
| Calls in one test | 60 in total, 6 open at once |
| Slow saves at the same time, everyone together | 15. They have their own connections, so nothing else waits for them |
| Looking at pages and reports, one connection | 1,500 a minute |
| Time for a request to arrive | 10 seconds |
| Database connections | 30, or 60 while an update replaces the old server. Postgres allows 100 |

**Run one server only.** The counts are kept in memory, so two servers would each allow the full amount. Verdicts would still be right. [When a second one would be needed](ARCHITECTURE.md#one-server-on-purpose).
