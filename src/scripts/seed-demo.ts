/**
 * Seeds the demo group `final-demo` for the CIS 285 final project.
 *
 * `.devcontainer/post-create.sh` runs this (`npm run seed:demo`) on every new
 * Codespace, after `npm ci` has applied all migrations, under `set -e`. So it
 * must be idempotent and must never fail on a fresh database:
 *
 * - Everything runs in one transaction: the old demo group is deleted (the
 *   cascade removes its participants, expenses, shares and activities) and
 *   recreated with fixed ids. Running it twice leaves exactly one demo group.
 * - It only uses category 0 ("General"), which the migrations always create.
 * - On any error the transaction is rolled back, a clear error is printed, and
 *   the script still exits 0. post-create.sh runs under `set -e`, and a failed
 *   postCreateCommand stops the dev container lifecycle before
 *   postAttachCommand (`npm run dev`) starts the app. A missing demo group must
 *   never stop the app from starting.
 *
 * It talks to postgres through `pg`, like `perf/seed.ts`: the generated
 * Prisma 7 client is ESM-only and cannot be loaded from the CommonJS context
 * tsx runs this script in.
 *
 * The group starts **closed**, so the "Closed" banner shows straight away.
 */
import 'dotenv/config'
import { Client } from 'pg'

const GROUP_ID = 'final-demo'

const participants = [
  { id: 'final-demo-p-ava', name: 'Ava' },
  { id: 'final-demo-p-ben', name: 'Ben' },
  { id: 'final-demo-p-cleo', name: 'Cleo' },
]
const everyone = participants.map((p) => p.id)

// Amounts are in minor units (cents). Every expense uses category 0
// (Uncategorized / General), created by the 20240108194443_add_categories
// migration.
const GENERAL_CATEGORY_ID = 0
const expenses = [
  {
    id: 'final-demo-e-lodge',
    title: 'Ski lodge (2 nights)',
    amount: 48000,
    categoryId: GENERAL_CATEGORY_ID,
    paidById: 'final-demo-p-ava',
    paidFor: everyone,
    date: '2026-11-20',
  },
  {
    id: 'final-demo-e-groceries',
    title: 'Groceries',
    amount: 8650,
    categoryId: GENERAL_CATEGORY_ID,
    paidById: 'final-demo-p-ben',
    paidFor: everyone,
    date: '2026-11-20',
  },
  {
    id: 'final-demo-e-dinner',
    title: 'Dinner in town',
    amount: 12300,
    categoryId: GENERAL_CATEGORY_ID,
    paidById: 'final-demo-p-cleo',
    paidFor: everyone,
    date: '2026-11-21',
  },
  {
    id: 'final-demo-e-lift',
    title: 'Lift tickets',
    amount: 15000,
    categoryId: GENERAL_CATEGORY_ID,
    paidById: 'final-demo-p-ava',
    paidFor: ['final-demo-p-ava', 'final-demo-p-ben'],
    date: '2026-11-21',
  },
]

async function main() {
  const connectionString =
    process.env.POSTGRES_URL_NON_POOLING ?? process.env.POSTGRES_PRISMA_URL
  if (!connectionString) {
    throw new Error(
      'Set POSTGRES_URL_NON_POOLING or POSTGRES_PRISMA_URL (see .env.example).',
    )
  }

  const client = new Client({ connectionString })
  await client.connect()
  try {
    await client.query('BEGIN')

    await client.query('DELETE FROM "Group" WHERE id = $1', [GROUP_ID])

    await client.query(
      `INSERT INTO "Group" (id, name, information, currency, "currencyCode", "closedAt")
       VALUES ($1, $2, $3, $4, $5, now())`,
      [
        GROUP_ID,
        'Ski trip 2026',
        'Demo group for the "Close a group" feature. It starts closed: ' +
          'click "Reopen group" to add, edit or delete expenses again.',
        '$',
        'USD',
      ],
    )

    for (const p of participants) {
      await client.query(
        'INSERT INTO "Participant" (id, name, "groupId") VALUES ($1, $2, $3)',
        [p.id, p.name, GROUP_ID],
      )
    }

    for (const [index, e] of expenses.entries()) {
      // Distinct createdAt values keep the list order stable.
      const createdAt = new Date(Date.UTC(2026, 10, 20 + index, 12))
      await client.query(
        `INSERT INTO "Expense"
           (id, "groupId", "expenseDate", title, "categoryId", amount,
            "paidById", "isReimbursement", "splitMode", "createdAt",
            "recurrenceRule")
         VALUES ($1, $2, $3, $4, $5, $6, $7, false, 'EVENLY', $8, 'NONE')`,
        [
          e.id,
          GROUP_ID,
          e.date,
          e.title,
          e.categoryId,
          e.amount,
          e.paidById,
          createdAt,
        ],
      )
      for (const participantId of e.paidFor) {
        await client.query(
          `INSERT INTO "ExpensePaidFor" ("expenseId", "participantId", shares)
           VALUES ($1, $2, 1)`,
          [e.id, participantId],
        )
      }
      await client.query(
        `INSERT INTO "Activity"
           (id, "groupId", time, "activityType", "participantId", "expenseId", data)
         VALUES ($1, $2, $3, 'CREATE_EXPENSE', $4, $5, $6)`,
        [
          `final-demo-a-${e.id}`,
          GROUP_ID,
          createdAt,
          e.paidById,
          e.id,
          e.title,
        ],
      )
    }

    await client.query(
      `INSERT INTO "Activity" (id, "groupId", time, "activityType", "participantId")
       VALUES ($1, $2, now(), 'CLOSE_GROUP', $3)`,
      ['final-demo-a-close', GROUP_ID, participants[0].id],
    )

    await client.query('COMMIT')
    console.log(
      `Seeded closed demo group "${GROUP_ID}" with ${participants.length} participants and ${expenses.length} expenses.`,
    )
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    await client.end()
  }
}

main().catch((error) => {
  // Exit 0 on purpose: see the header comment. The message says what to do.
  console.error(
    [
      '',
      '*** seed:demo FAILED: the demo group "final-demo" was NOT created. ***',
      `Reason: ${error instanceof Error ? error.message : String(error)}`,
      'Nothing was changed (the transaction was rolled back). The app still',
      'starts. Fix the problem above, then run: npm run seed:demo',
      '',
    ].join('\n'),
  )
  process.exitCode = 0
})
