# AI Log - CIS 285 Final Project

## 2026-12-02 — Diagram the existing Spliit system

**Tool:** Claude Code

**Prompt (short version):** Diagram the existing Spliit system without changing any code. Create `design/final/architecture.puml` (a PlantUML component diagram covering the browser, Next.js pages/components, the tRPC routers, shared `src/lib/` logic, Prisma and PostgreSQL, grouped by layer with real file names) and `design/final/data-model.puml` (a class diagram of every Prisma model and enum, with fields, types and relationship multiplicities). Check that both are valid PlantUML, and start this AI log.

**Summary:** I wrote a layered component diagram based on the actual imports in the code. It shows the path Browser → `src/app` pages/components → `trpc/client.tsx` → `/api/trpc` route → `src/trpc/routers/*` → `src/lib/api.ts` (plus `balances.ts`, `totals.ts`, `schemas.ts`) → `lib/prisma.ts` → PostgreSQL. It also shows the side paths that skip tRPC: server actions, the CSV/JSON export routes, cron, health checks, S3 and OpenAI. I also wrote a class diagram of all 8 models and 3 enums in `prisma/schema.prisma`, with multiplicities, cascade rules, and dotted lines for the id columns that have no foreign key. A script confirmed the PlantUML structure is consistent. A real render wasn't possible because Java isn't installed in the Codespace.

## 2026-12-02 — Simplify the architecture diagram

**Tool:** Claude Code

**Prompt (short version):** The architecture diagram is accurate but too cluttered to read. Rewrite `design/final/architecture.puml` as a cleaner top-to-bottom layered diagram: Browser → Next.js pages/components → tRPC API → `src/lib/` → Prisma Client → PostgreSQL, with S3 and OpenAI in a small box to the side. Show 4–6 grouped components per layer and about 15 or fewer labeled arrows, and keep the "add an expense" path visible. Don't touch `data-model.puml` or any app code, and don't commit. Log the revision.

**Summary:** I rewrote the diagram with 24 elements (down from about 60) and exactly 15 labeled arrows. Related files are grouped into one box each, for example "groups/expenses router: list, get, create, update, delete". Bold blue arrows trace the add-expense path: the expense form → `trpc.groups.expenses.create` → `/api/trpc` route → `_app.ts`/`init.ts` → expenses router → `lib/api.ts` `createExpense()` → Prisma Client → PostgreSQL. Dotted arrows mark the calls that bypass tRPC (server actions to OpenAI, client-side totals), and a legend lists the side routes that were left out. A script confirmed the PlantUML structure, but the diagram still can't be rendered here because Java isn't installed.

## 2026-12-02 — Fix clipped text in architecture diagram
**Tool:** Claude Code. Fixed labels cut off at the right edge of `architecture.puml`: moved the legend to the bottom left, shortened and split its lines, and shortened the dotted "client-side" arrow label to "client-side\ncalcs".

## 2026-12-02 — Feature plan for F1: Close a group

**Tool:** Claude Code

**Prompt (short version):** Write the feature plan for F1 "Close a group" in `docs/final/feature-plan.md` using the given outline: Part A summary, the files to change, FR/NFR requirements with Given/When/Then, and the design (DB field, tRPC API and closed check, UI and strings, a sequence diagram, a testing plan). Create `design/final/sequence.puml`. No code, schema or migration changes, no branches or commits.

**Summary:** I read the expense and group procedures, `lib/api.ts`, the group layout, `delete-group-notice.tsx` and the Jest setup. Then I wrote a plan that copies the existing soft-delete pattern (`deleteAt`, `scheduleGroupDeletion`/`restoreGroup`, `DeleteGroupNotice`):
- a nullable `closedAt` field (migration `add_group_closed_at`)
- `groups.close` and `groups.reopen` procedures
- an `assertGroupOpen` check in `lib/api.ts` that returns `PRECONDITION_FAILED`
- a banner that shows on every group tab

While reading the code I found that the recurring-expense job (`createRecurringExpenses`) creates expenses without going through `createExpense`, so it needs its own closed-group filter. I also created `design/final/sequence.puml` for closing a group and for a rejected add-expense, and recorded the baseline of 510 passing Jest tests.

## 2026-12-02 — Revise the feature plan after review

**Tool:** Claude Code

**Prompt (short version):** Update `docs/final/feature-plan.md` (plan only, no code, schema, migration or Part A diagram changes, no commit). Apply the accepted review changes: expense ownership, participant removal while closed, the race wording, transactions, BalancesAndReimbursements, the error toasts, new tests, and listing `sequence.puml`. Narrow NFR-01 to `npm test`, `check-types` and `lint`, and add an idempotent `seed:demo` script that leaves the "final-demo" group closed. Keep it to 2–3 pages, update `sequence.puml` if needed, and log the review.

**Review.** Reviewer: GitHub Copilot Chat (default model). Its suggestions (paraphrased) and the decision on each:
1. `updateExpense`/`deleteExpense` should check that the expense belongs to the requested group before the closed check. — **Accepted.**
2. Removing a participant through `updateGroup` cascades to expenses, which bypasses the closed lock. — **Accepted** (closed groups only).
3. The check-then-write race lets a request slip through while the group is closing. — **Accepted as a wording change only**: still out of scope, and FR-03 now allows requests that already passed the check to finish.
4. Run `closeGroup`/`reopenGroup` and their activity insert in one transaction. — **Accepted.**
5. The file table is missing `BalancesAndReimbursements`, which renders `ReimbursementList`. — **Accepted.**
6. Say how the create, edit and delete callbacks handle the error. — **Accepted.**
7. Add tests for the new checks and an automated test for the recurring catch-up. — **Partially accepted**: unit tests added for 1 and 2; the recurring catch-up stays a manual check.
8. (a) List `design/final/sequence.puml` in the file table. — **Accepted.** (b) Update the Part A diagrams for the new feature. — **Rejected**: Part A diagrams only the existing system.

My own review added: NFR-01 now promises only `npm test`, `npm run check-types` and `npm run lint` (no Playwright). A `seed:demo` script and `src/scripts/seed-demo.ts` were added; `.devcontainer/post-create.sh` runs it on every new Codespace, so it must be idempotent and must never fail on a fresh database.

**Summary:** I updated the plan:
- `getExpense` ignores its `groupId` argument, so update and delete now check that the expense belongs to the group, then check that group's closed state, before logging anything.
- `updateGroup` refuses to remove participants with expenses while a group is closed.
- Close and reopen each run in one `$transaction`.
- The demo seed uses `pg` directly, like `perf/seed.ts`, because the generated Prisma 7 client can't be loaded from tsx.

The testing plan is now U1–U9. I also updated `sequence.puml` part (a) to show the transaction. A script confirmed its structure, but it couldn't be rendered because Java isn't available.

## 2026-12-02 — Tighten the feature plan
**Tool:** Claude Code. I shortened `docs/final/feature-plan.md` from about 2,550 to 2,100 words (about 1,865 not counting table and diagram symbols). The trims were in Section 1, the request trace, the other-ways list, out of scope, the UI sketch and repeated wording. FRs, NFR-01, file table rows, API rules, seed rules and U1–U9 are unchanged.
