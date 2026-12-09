# Feature plan: Close a group

## 1. Existing system (Part A)

**Architecture.** `design/final/architecture.puml` shows layers: pages and components (`src/app/`, `src/components/`) call tRPC hooks (`src/trpc/client.tsx`) → `src/app/api/trpc/[trpc]/route.ts` → `appRouter` (`routers/_app.ts`, `init.ts`) → zod-validated procedures in `src/trpc/routers/` → `src/lib/` (`api.ts` data access; `balances.ts`/`totals.ts`/`shares.ts` calculations; `schemas.ts`) → the Prisma singleton `lib/prisma.ts` → PostgreSQL. S3 and OpenAI sit to the side.

**Data model.** `design/final/data-model.puml` shows 8 models. A **Group** owns **Participants**, **Expenses** and **Activities** (cascade). An Expense has a payer (`paidById`), an optional **Category**, **ExpenseDocuments**, 0..1 **RecurringExpenseLink**, and shares in **ExpensePaidFor** (`expenseId` + `participantId`, `shares`). Both Participant links cascade, so deleting a participant deletes the expenses they paid and their shares. Enums: `SplitMode`, `RecurrenceRule`, `ActivityType`. `Activity.participantId`/`expenseId` and `RecurringExpenseLink.groupId` have no foreign key. Group's only lifecycle field is `deleteAt`.

**Request trace: "add an expense".**
1. `expenses/create/page.tsx` → `CreateExpenseForm` (`create-expense-form.tsx`) mints the id with `randomId()`.
2. `ExpenseForm` (`expense-form.tsx`) validates with `zodResolver(expenseFormSchema)` (`lib/schemas.ts`); `submit()` calls `onSubmit`.
3. `trpc.groups.expenses.create.useMutation().mutateAsync(...)` POSTs to `/api/trpc` via `httpBatchLink` + superjson.
4. `route.ts` → `fetchRequestHandler` → `appRouter` → `groupsRouter` → `groupExpensesRouter` → `createGroupExpenseProcedure` (`expenses/create.procedure.ts`).
5. `.input(z.object({ groupId, expenseFormValues: expenseFormSchema, participantId, expenseId }))` validates again on the server.
6. `createExpense()` (`lib/api.ts`): `getGroup()`, participant check, `logActivity(CREATE_EXPENSE)`, `prisma.expense.create(...)` with nested `paidFor`/`documents`.
7. Prisma INSERTs `Expense`, `ExpensePaidFor`, `ExpenseDocument` (and `RecurringExpenseLink`); the form invalidates queries and navigates back.

## 2. Existing code I will change

| File | Now | Change |
|---|---|---|
| `prisma/schema.prisma` | `Group` has `deleteAt`; the `ActivityType` enum. | Add `closedAt DateTime?`, `CLOSE_GROUP` and `REOPEN_GROUP`. |
| `prisma/migrations/<ts>_add_group_closed_at/` | (new) | Created by `prisma migrate dev --name add_group_closed_at`. |
| `src/lib/api.ts` | All data access. `getExpense(groupId, id)` **ignores `groupId`**. `deleteExpense` never loads the group. `updateGroup` deletes omitted participants. | Add `assertGroupOpen()`. `createExpense`: closed check. `updateExpense`/`deleteExpense`: check the expense belongs to the group, then the closed check. `updateGroup`: a closed-only participant check. Add `closeGroup`/`reopenGroup` (each in one transaction). `createRecurringExpenses`: skip closed groups. |
| `src/trpc/routers/groups/{close,reopen}.procedure.ts` | (new) | Mutations with zod input. |
| `src/trpc/routers/groups/index.ts` | Registers the group procedures. | Register `close` and `reopen`. |
| `src/trpc/routers/groups/expenses/*.procedure.ts`, `groups/update.procedure.ts` | Validate input and call `lib/api.ts`. | **No change.** The `TRPCError`s from `lib/api.ts` pass through. |
| `src/app/groups/[groupId]/group-closed-notice.tsx` | (new) | The "Closed" banner with a Reopen button, modelled on `delete-group-notice.tsx`. |
| `src/app/groups/[groupId]/layout.client.tsx` | Renders `GroupHeader` and `DeleteGroupNotice` on every group tab. | Render `<GroupClosedNotice />` too. |
| `src/app/groups/[groupId]/edit/edit-group.tsx` + new `edit/close-group-button.tsx` | The Settings page that wraps `GroupForm`. | Add a Close/Reopen Card below the form. |
| `src/app/groups/[groupId]/expenses/page.client.tsx` | Shows the receipt and "+" create buttons. | Hide both while the group is closed. |
| `src/app/groups/[groupId]/balances/balances-and-reimbursements.tsx` | Gets `group` from `useCurrentGroup()` and renders `ReimbursementList`. | Pass the new prop `isClosed={!!group?.closedAt}`. |
| `src/app/groups/[groupId]/reimbursement-list.tsx` | Renders a "Mark as paid" link to the create page with values filled in. | Add an `isClosed` prop and hide the link when it is true. |
| `src/app/groups/[groupId]/expenses/{create,edit}-expense-form.tsx` | Call the create, update and delete mutations. Server errors are not shown to the user. | Show a destructive toast on `PRECONDITION_FAILED` (§4). |
| `src/app/groups/[groupId]/activity/activity-item.tsx` | Maps each `ActivityType` to a message. | Add `CLOSE_GROUP`/`REOPEN_GROUP`. |
| `messages/en-US.json` | UI strings; other locales fall back to en-US (`deepmerge` in `src/i18n/request.ts`). | New strings (§4). |
| `src/lib/api.test.ts` | Jest tests with a mocked `./prisma`. | Tests U1–U9 (§4). |
| `src/scripts/seed-demo.ts` | (new) | An idempotent demo seed (§4). |
| `package.json` | Has scripts such as `test`, `lint` and `check-types`. | Add `"seed:demo": "tsx ./src/scripts/seed-demo.ts"`. |
| `README.md` | Upstream README. | Add a grader note: the demo group starts closed; click **Reopen group** to try the rest. |
| `design/final/sequence.puml` | (new) | Sequence diagram (§4). |

**Other ways expenses change:**
- **Recurring** (`createRecurringExpenses()`, run on every expense read, bypasses `createExpense`): **must respect closed** — add `currentFrameExpense: { group: { closedAt: null } }` to its `findMany`; after reopening it catches up on missed occurrences (intended).
- **Participant removal** (`groups.update`, cascades): **must respect closed** (FR-03).
- **Already covered:** receipt/category server actions only read; "Mark as paid" uses the create procedure; no import exists; export is read-only.
- **Group purge** (cron): unchanged; closed groups can still be scheduled for deletion.

## 3. Requirements

**FR-01 Close a group.** *Given* an open group, *when* a user clicks "Close group" in Settings and confirms, *then* `Group.closedAt` is set to the current time and a `CLOSE_GROUP` activity is recorded, atomically, and the button changes to "Reopen group".

**FR-02 Reopen a group.** *Given* a closed group, *when* a user clicks "Reopen group" (on the banner or in Settings), *then* `closedAt` becomes `null` and a `REOPEN_GROUP` activity is recorded, atomically, the banner disappears, and expenses can be changed again.

**FR-03 The server rejects expense changes while closed.**
- *Given* a group that is closed when the server checks it, *when* any client calls `groups.expenses.create`, `.update` or `.delete` for it, *then* the server returns `PRECONDITION_FAILED` "This group is closed. Reopen it to add, edit or delete expenses." and writes no expense or activity row.
- *Given* a closed group, *when* `groups.update` would remove a participant who paid for or shares in any expense, *then* the server returns `PRECONDITION_FAILED` "This group is closed. Reopen it to remove participants who have expenses." and changes nothing.
- *Given* a closed group with a recurring expense that is due, *when* its expenses are listed, *then* no new occurrence is created.
- Requests that passed the closed check before the group was closed may still complete. Open groups behave exactly as today.

**FR-04 Closed banner.** *Given* a closed group, *when* a user opens any group tab (Expenses, Balances, Stats, Activity, Information, Settings), *then* a "Closed" banner with the closing date and a "Reopen group" button appears under the header, and the "+", receipt and "Mark as paid" buttons are hidden. If a change is still attempted (for example from a stale tab), a destructive error toast appears.

**NFR-01 No regressions.** Existing groups count as open (`closedAt` is null), and every existing feature works as before on open groups. `npm test` (baseline: **42 suites / 510 tests passing**, 2026-12-02, plus the new tests), `npm run check-types` and `npm run lint` all pass.

**Out of scope:**
- Permissions on who may close or reopen (no accounts, like delete/restore).
- Locking other settings while closed: name, currency, information, renaming or adding participants, removing participants without expenses.
- An API for other clients; closing automatically.
- Closed state in the recent-groups list; translations for other locales.
- One transaction for the closed check and the expense write (the race allowed in FR-03).
- Other open tabs don't update live; a tab shows the closed/open state as of its last load until it is refreshed. The server always enforces the current state.

## 4. Design

**Database.** `closedAt DateTime?` (`null` = open), not `isClosed Boolean`: it also records when the group closed (shown in the banner), mirrors `deleteAt` and its conditional-`updateMany` pattern, and needs no backfill. The migration **`add_group_closed_at`** also adds `CLOSE_GROUP` and `REOPEN_GROUP` to `ActivityType`. `getGroup()` returns all scalars, so `closedAt` reaches the client through `groups.get` unchanged.

**API.** All errors are `TRPCError`s thrown in `src/lib/api.ts`, which tRPC returns as HTTP status + code + message.
- **`groups.close` / `groups.reopen`** take input `z.object({ groupId: z.string().min(1), participantId: z.string().optional() })` and call `closeGroup`/`reopenGroup`. Each runs one `prisma.$transaction(async (tx) => …)` that does two things:
  - `tx.group.updateMany({ where: { id, closedAt: null }, data: { closedAt: new Date() } })`. Reopen uses `closedAt: { not: null }` → `null`. This conditional update guard stays, so two clicks at the same moment can't both succeed.
  - If `count === 0`, throw `NOT_FOUND` (no such group) or `PRECONDITION_FAILED` ("Group is already closed/open"), which rolls the transaction back. Otherwise `tx.activity.create(...)` writes the activity inside the same transaction. `logActivity` gains an optional `tx` parameter for this.
- **`assertGroupOpen(group)`** throws `PRECONDITION_FAILED` with the FR-03 message if `group.closedAt` is set. It is called **before `logActivity()` and before any write** in:
  - `createExpense`, after `getGroup(groupId)`.
  - `updateExpense` and `deleteExpense`. These first load the expense and throw `NOT_FOUND` "Invalid expense ID" if it is missing or `expense.groupId !== groupId`. Only then do they load that group and call `assertGroupOpen`. This means an expense can never be changed through another group's id, and the closed state checked is always that of the group that owns the expense.
- **`updateGroup`**, only when `existingGroup.closedAt` is set, computes the participants that would be removed. If any of them paid for or shares in an expense (`expense.count` on `paidById` / `paidFor.some`), it throws `PRECONDITION_FAILED` before `logActivity`. Open groups are not affected.

**UI.** `GroupClosedNotice` (shadcn `Card` + `Button`) in `layout.client.tsx` shows on every tab. `CloseGroupButton` sits in Settings below `GroupForm`; closing asks for confirmation in a `Dialog`. Buttons are hidden as listed in the file table. The create callback (`create-expense-form.tsx`) and the edit and delete callbacks (`edit-expense-form.tsx`) all show a destructive toast with the server's message when `error.data?.code === 'PRECONDITION_FAILED'`, and stay on the page. The create form keeps minting a new expense id after a failed save.

New `messages/en-US.json` strings:

```json
"GroupClosedNotice": { "title": "Closed",
  "description": "This group was closed on {date}. Expenses can no longer be added, edited or deleted.",
  "reopen": "Reopen group",
  "ErrorToast": { "title": "Could not reopen the group", "description": "Reload the page to see its current state." } },
"CloseGroup": { "title": "Close group",
  "description": "Closing a group freezes its expenses. You can reopen it at any time.",
  "close": "Close group", "reopen": "Reopen group",
  "confirmTitle": "Close this group?",
  "confirmDescription": "No one will be able to add, edit or delete expenses until it is reopened.",
  "errorTitle": "This group is closed" },
"Activity": { …, "groupClosed": "Group closed by <strong>{participant}</strong>.",
  "groupReopened": "Group reopened by <strong>{participant}</strong>." }
```

```
Ski trip 2026
[Expenses] [Balances] [Stats] [Activity] [Info] [Settings]
┃ Closed — closed on 1 December 2026. Expenses can no
┃ longer be added, edited or deleted.   [ Reopen group ]
Expenses                                 [Export]  (no +)
```

**Sequence diagram.** `design/final/sequence.puml`: (a) closing, with the conditional `UPDATE` and the `Activity` INSERT in one `$transaction`; (b) a rejected add-expense, where `assertGroupOpen` throws `PRECONDITION_FAILED` before any INSERT → HTTP 412 → toast.

**Demo seed.** `npm run seed:demo` runs `src/scripts/seed-demo.ts`. `.devcontainer/post-create.sh` (with `set -e`) runs it on **every new Codespace** after `npm ci` has applied all migrations, so it must be **idempotent** and must **never fail on a fresh database**:
- **Connection.** It uses `pg` directly with `dotenv` (`POSTGRES_URL_NON_POOLING ?? POSTGRES_PRISMA_URL`), like `perf/seed.ts`, because the generated Prisma 7 client cannot be loaded from tsx.
- **One transaction.** It deletes the group with `id = 'final-demo'` if present (the cascade removes its participants, expenses and activities). It then inserts the group with fixed ids: 3 participants and about 4 non-recurring expenses, using category 0, which the migrations always create. It sets `closedAt = now()`, so the banner shows immediately.
- **Errors** roll back, print a clear message ("seed:demo FAILED … run: npm run seed:demo") and **exit 0**. `post-create.sh` runs under `set -e`, and a failed `postCreateCommand` stops the dev container lifecycle before `postAttachCommand` runs `npm run dev`. A missing demo group must never stop the app from starting. Running it twice leaves exactly one demo group.

**Testing plan.** Unit tests go in `src/lib/api.test.ts` with `./prisma` mocked, and `$transaction` calling its callback with a mocked `tx`.

| # | Test | FR |
|---|---|---|
| U1 | `closeGroup`: the `tx.group.updateMany` guard is `closedAt: null`, and `tx.activity.create(CLOSE_GROUP)` runs in the same transaction. If `count` is 0 it throws `PRECONDITION_FAILED` and creates no activity. | FR-01 |
| U2 | `reopenGroup`: the guard is `closedAt: { not: null }`, it sets `null`, and `REOPEN_GROUP` is written in the same transaction. If `count` is 0 it throws and creates no activity. | FR-02 |
| U3 | `createExpense` on a closed group → `PRECONDITION_FAILED`; no `activity.create`, no `expense.create`. | FR-03 |
| U4 | Same for `updateExpense` (no `expense.update`) and `deleteExpense` (no `expense.delete`). | FR-03 |
| U5 | `updateExpense`/`deleteExpense` with an expense from **another group** → `NOT_FOUND`; nothing logged or written. | FR-03 |
| U6 | `updateGroup` on a closed group that drops a participant with expenses → `PRECONDITION_FAILED`, no `group.update`. The same call on an **open** group still runs `group.update`. | FR-03, NFR-01 |
| U7 | `createExpense` on an open group still calls `expense.create`. | NFR-01 |
| U8 | `getGroupExpenses` passes a recurring-link filter that excludes closed groups. | FR-03 |
| U9 | `appRouter.createCaller({}).groups.expenses.create` on a closed group rejects with code `PRECONDITION_FAILED`. | FR-03 |

Manual checks:
- **FR-01/02:** close in Settings, reopen from the banner; both appear in Activity; adding works again.
- **FR-03:** close in tab A, then create, edit and delete an expense in tab B (toast each time, nothing changes); removing a participant who has expenses is rejected; a daily recurring expense creates nothing while closed and catches up after reopening.
- **FR-04:** all six tabs show the banner; "+", the receipt button and "Mark as paid" are hidden.
- **Seed:** run `npm run seed:demo` twice → one closed "final-demo" group with 3 participants.
- **NFR-01:** `npm test`, `npm run check-types`, `npm run lint`.

## 5. Test results

Run on 2026-12-02 in the Codespace. Jest runs two projects, so each unit test runs twice: `npm test` went from 42 suites / 510 tests (baseline) to **42 suites / 540 tests, all passing** (15 new tests × 2). "Manual" rows are the browser checks from §4. They were run by hand on `/groups/final-demo` after implementation. Participant removal and recurring expenses while closed are covered by unit tests (U6, U8), not by manual checks.

| Requirement | Test | Result |
|---|---|---|
| FR-01 Close a group | U1 `closeGroup`: guard `closedAt: null`, `CLOSE_GROUP` written with `tx` in the same transaction | Pass |
| FR-01 | U1 `closeGroup` on an already-closed group → `PRECONDITION_FAILED`, no activity | Pass |
| FR-01 | U1 `closeGroup` on an unknown group → `NOT_FOUND` | Pass |
| FR-01 | Manual: close from Settings with confirmation brings the banner back, the button changes to "Reopen group", and Activity shows "Group closed by" | Pass |
| FR-02 Reopen a group | U2 `reopenGroup`: guard `closedAt: { not: null }` → `null`, `REOPEN_GROUP` in the same transaction | Pass |
| FR-02 | U2 `reopenGroup` on an open group → `PRECONDITION_FAILED`, no activity | Pass |
| FR-02 | Manual: reopen from the banner removes the banner, expenses can be added again, and Activity shows "Group reopened by" | Pass |
| FR-03 Server rejects changes | U3 `createExpense` on a closed group → `PRECONDITION_FAILED`, no activity or expense written | Pass |
| FR-03 | U4 `updateExpense` / `deleteExpense` on a closed group → `PRECONDITION_FAILED`, nothing written | Pass |
| FR-03 | U5 `updateExpense` / `deleteExpense` with another group's expense → `NOT_FOUND`, nothing written | Pass |
| FR-03 | U6 `updateGroup` dropping a participant with expenses on a closed group → `PRECONDITION_FAILED`, no `group.update` | Pass |
| FR-03 | U8 `getGroupExpenses`: recurring-link query filters `currentFrameExpense.group.closedAt: null` | Pass |
| FR-03 | U9 `appRouter.createCaller().groups.expenses.create` on a closed group → `PRECONDITION_FAILED` with the FR-03 message | Pass |
| FR-03 | Manual (stale tab): saving a new expense after the group was closed shows the error toast, and the expense is not in the expense list or Activity after a refresh. Editing and deleting an expense while closed also show the toast and change nothing. | Pass |
| FR-04 Closed banner | Manual: the Closed banner with the date appears on all six tabs; "+", the receipt button and "Mark as paid" are hidden | Pass |
| NFR-01 No regressions | U6 `updateGroup` on an open group still runs `group.update` (no extra check) | Pass |
| NFR-01 | U7 `createExpense` on an open group still logs and creates the expense | Pass |
| NFR-01 | `npm test`: 42 suites / 540 tests | Pass |
| NFR-01 | `npm run check-types` (`tsc --noEmit`) | Pass (no errors) |
| NFR-01 | `npm run lint` (oxlint) | Pass (exit 0; 21 warnings, all in files the feature did not change or in unchanged code) |
| Demo seed (§4) | `npm run seed:demo` twice → exactly one `final-demo` group, closed, 3 participants, 4 expenses (category 0) | Pass |
| Demo seed (§4) | `npm run seed:demo` with an unreachable database under `set -e` → clear error, exit 0, caller continues | Pass |
