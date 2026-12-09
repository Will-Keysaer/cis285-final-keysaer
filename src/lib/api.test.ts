import { appRouter } from '@/trpc/routers/_app'
import { TRPCError } from '@trpc/server'
import {
  closeGroup,
  createExpense,
  deleteExpense,
  getGroupExpenses,
  GROUP_CLOSED_MESSAGE,
  reopenGroup,
  updateExpense,
  updateGroup,
} from './api'
import { prisma } from './prisma'
import { ExpenseFormValues, GroupFormValues } from './schemas'

jest.mock('./prisma', () => ({
  prisma: {
    $transaction: jest.fn(),
    activity: { create: jest.fn() },
    expense: {
      count: jest.fn(),
      create: jest.fn(),
      delete: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    group: {
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    recurringExpenseLink: { findMany: jest.fn() },
  },
}))

// Importing appRouter (U9) loads delete.procedure.ts -> featureFlags.ts ->
// env.ts, whose envSchema.parse(process.env) throws when POSTGRES_* are unset
// (as in CI, which has no .env). No code path in these tests reads `env`, so
// an empty object is enough and keeps them independent of the environment.
// './env' is the same module featureFlags.ts imports.
jest.mock('./env', () => ({ env: {} }))

// superjson is ESM-only and cannot be loaded by Jest. `createCaller` (U9)
// skips serialization, so the transformer only needs to exist.
jest.mock('superjson', () => ({
  __esModule: true,
  default: {
    serialize: (v: unknown) => ({ json: v }),
    deserialize: ({ json }: { json: unknown }) => json,
    registerCustom: () => {},
  },
}))

let mockIdCount = 0
jest.mock('./random', () => ({
  randomId: () => `random-id-${++mockIdCount}`,
}))

describe('getGroupExpenses', () => {
  it('copies the documents of a recurring expense to the next occurrence instead of moving them', async () => {
    const document = {
      id: 'document-1',
      url: 'https://example.com/receipt.jpg',
      width: 800,
      height: 600,
      expenseId: 'expense-1',
    }
    const currentFrameExpense = {
      id: 'expense-1',
      groupId: 'group-1',
      title: 'Rent',
      amount: 1000,
      categoryId: 0,
      paidById: 'participant-1',
      recurrenceRule: 'DAILY',
      createdAt: new Date(),
      category: null,
      paidBy: { id: 'participant-1' },
      paidFor: [
        { expenseId: 'expense-1', participantId: 'participant-1', shares: 1 },
      ],
      documents: [document],
    }

    const createExpense = jest.fn(async ({ data }) => ({
      ...currentFrameExpense,
      id: data.id,
      createdAt: new Date(),
    }))
    const transaction = {
      expense: { create: createExpense },
      recurringExpenseLink: { update: jest.fn() },
    }

    jest.mocked(prisma.recurringExpenseLink.findMany).mockResolvedValue([
      {
        id: 'link-1',
        groupId: 'group-1',
        currentFrameExpenseId: 'expense-1',
        // An hour ago, so exactly one daily occurrence is due.
        nextExpenseDate: new Date(Date.now() - 60 * 60 * 1000),
        nextExpenseCreatedAt: null,
        currentFrameExpense,
      },
    ] as never)
    jest
      .mocked(prisma.$transaction)
      .mockImplementation((async (callback: (tx: unknown) => unknown) =>
        callback(transaction)) as never)
    jest.mocked(prisma.expense.findMany).mockResolvedValue([])

    await getGroupExpenses('group-1')

    expect(createExpense).toHaveBeenCalledTimes(1)
    const { documents } = createExpense.mock.calls[0][0].data
    expect(documents).toEqual({
      createMany: {
        data: [
          {
            id: expect.any(String),
            url: document.url,
            width: document.width,
            height: document.height,
          },
        ],
      },
    })
    // Reusing the id would point the existing document at the new expense
    // and take it away from the expense it was uploaded for.
    expect(documents.createMany.data[0].id).not.toBe(document.id)
  })
})

describe('createRecurringExpenses', () => {
  const day = (date: Date) => date.toISOString().slice(0, 10)

  function setUp({
    recurrenceRule,
    expenseDate,
    nextExpenseDate,
    anchorDay,
  }: {
    recurrenceRule: string | null
    expenseDate: Date
    nextExpenseDate: Date
    anchorDay: number | null
  }) {
    const currentFrameExpense = {
      id: 'expense-1',
      groupId: 'group-1',
      title: 'Rent',
      amount: 1000,
      categoryId: 0,
      paidById: 'participant-1',
      recurrenceRule,
      expenseDate,
      createdAt: new Date(),
      category: null,
      paidBy: { id: 'participant-1' },
      paidFor: [],
      documents: [],
    }
    const createExpense = jest.fn(async ({ data }) => ({
      ...currentFrameExpense,
      id: data.id,
      expenseDate: data.expenseDate,
      createdAt: new Date(),
    }))
    const updateLink = jest.fn()
    const transaction = {
      expense: { create: createExpense },
      recurringExpenseLink: { update: updateLink },
    }
    jest.mocked(prisma.recurringExpenseLink.findMany).mockResolvedValue([
      {
        id: 'link-1',
        groupId: 'group-1',
        currentFrameExpenseId: 'expense-1',
        nextExpenseDate,
        nextExpenseCreatedAt: null,
        anchorDay,
        currentFrameExpense,
      },
    ] as never)
    jest
      .mocked(prisma.$transaction)
      .mockImplementation((async (callback: (tx: unknown) => unknown) =>
        callback(transaction)) as never)
    jest.mocked(prisma.expense.findMany).mockResolvedValue([])
    return { createExpense, updateLink }
  }

  beforeEach(() => jest.clearAllMocks())

  it.each([null, 'NONE'])(
    'creates nothing and returns when the rule is %p',
    async (recurrenceRule) => {
      const { createExpense } = setUp({
        recurrenceRule,
        expenseDate: new Date(Date.UTC(2025, 0, 31)),
        nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
        anchorDay: null,
      })

      await getGroupExpenses('group-1')

      expect(createExpense).not.toHaveBeenCalled()
    },
  )

  it('keeps the stored anchor day across a short month', async () => {
    const { createExpense } = setUp({
      recurrenceRule: 'MONTHLY',
      expenseDate: new Date(Date.UTC(2025, 0, 31)),
      nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
      anchorDay: 31,
    })

    await getGroupExpenses('group-1')

    const created = createExpense.mock.calls.map(([{ data }]) => data)
    expect(day(created[0].expenseDate)).toBe('2025-02-28')
    expect(day(created[1].expenseDate)).toBe('2025-03-31')
    expect(created[0].recurringExpenseLink.create.anchorDay).toBe(31)
  })

  it('derives the anchor day of a link created before the column existed', async () => {
    const { createExpense, updateLink } = setUp({
      recurrenceRule: 'MONTHLY',
      expenseDate: new Date(Date.UTC(2025, 0, 31)),
      nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
      anchorDay: null,
    })

    await getGroupExpenses('group-1')

    const created = createExpense.mock.calls.map(([{ data }]) => data)
    expect(day(created[1].expenseDate)).toBe('2025-03-31')
    expect(created[0].recurringExpenseLink.create.anchorDay).toBe(31)
    expect(updateLink.mock.calls[0][0].data.anchorDay).toBe(31)
  })

  it('repeats a yearly expense on 29 February in common years', async () => {
    const { createExpense } = setUp({
      recurrenceRule: 'YEARLY',
      expenseDate: new Date(Date.UTC(2024, 1, 29)),
      nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
      anchorDay: null,
    })

    await getGroupExpenses('group-1')

    const created = createExpense.mock.calls.map(([{ data }]) => data)
    expect(day(created[0].expenseDate)).toBe('2025-02-28')
    expect(day(created[1].expenseDate)).toBe('2026-02-28')
    expect(created[0].recurringExpenseLink.create.anchorDay).toBe(29)
  })
})

describe('updateExpense', () => {
  const existingExpense = {
    id: 'expense-1',
    groupId: 'group-1',
    title: 'Rent',
    expenseDate: new Date(Date.UTC(2025, 0, 15)),
    recurrenceRule: 'MONTHLY',
    paidFor: [{ expenseId: 'expense-1', participantId: 'participant-1' }],
    documents: [],
    recurringExpenseLink: {
      id: 'link-1',
      nextExpenseCreatedAt: null,
      nextExpenseDate: new Date(Date.UTC(2025, 1, 15)),
      anchorDay: 15,
    },
  }

  const formValues = (
    overrides: Partial<ExpenseFormValues>,
  ): ExpenseFormValues =>
    ({
      expenseDate: existingExpense.expenseDate,
      title: 'Rent',
      category: 0,
      amount: 1000,
      paidBy: 'participant-1',
      paidFor: [{ participant: 'participant-1', shares: 1 }],
      splitMode: 'EVENLY',
      isReimbursement: false,
      documents: [],
      recurrenceRule: 'MONTHLY',
      ...overrides,
    }) as ExpenseFormValues

  async function linkUpdate(values: ExpenseFormValues) {
    jest.mocked(prisma.group.findUnique).mockResolvedValue({
      id: 'group-1',
      participants: [{ id: 'participant-1' }],
    } as never)
    jest
      .mocked(prisma.expense.findUnique)
      .mockResolvedValue(existingExpense as never)
    await updateExpense('group-1', 'expense-1', values)
    return jest.mocked(prisma.expense.update).mock.calls[0][0].data
      .recurringExpenseLink
  }

  beforeEach(() => jest.clearAllMocks())

  it('reschedules the next occurrence from the new expense date', async () => {
    const link = await linkUpdate(
      formValues({ expenseDate: new Date(Date.UTC(2025, 0, 31)) }),
    )

    expect(link).toEqual({
      update: {
        nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
        anchorDay: 31,
      },
      delete: false,
    })
  })

  it('leaves the link alone when neither the date nor the rule changes', async () => {
    const link = await linkUpdate(formValues({ title: 'New rent' }))

    expect(link).toEqual({ delete: false })
  })

  it('only deletes the link when the rule is switched to NONE', async () => {
    const link = await linkUpdate(
      formValues({
        recurrenceRule: 'NONE',
        expenseDate: new Date(Date.UTC(2025, 0, 31)),
      }),
    )

    expect(link).toEqual({ delete: true })
  })

  it('schedules the next occurrence a year later when switching to yearly', async () => {
    const link = await linkUpdate(formValues({ recurrenceRule: 'YEARLY' }))

    expect(link?.update).toEqual({
      nextExpenseDate: new Date(Date.UTC(2026, 0, 15)),
      anchorDay: 15,
    })
  })

  it('clears the anchor day when switching to weekly', async () => {
    const link = await linkUpdate(formValues({ recurrenceRule: 'WEEKLY' }))

    expect(link?.update).toEqual({
      nextExpenseDate: new Date(Date.UTC(2025, 0, 22)),
      anchorDay: null,
    })
  })
})

describe('closing a group', () => {
  const openGroup = {
    id: 'group-1',
    closedAt: null,
    participants: [{ id: 'participant-1' }, { id: 'participant-2' }],
  }
  const closedGroup = {
    ...openGroup,
    closedAt: new Date(Date.UTC(2026, 11, 1)),
  }

  const expenseValues = {
    expenseDate: new Date(Date.UTC(2026, 10, 20)),
    title: 'Dinner',
    category: 0,
    amount: 3000,
    paidBy: 'participant-1',
    paidFor: [{ participant: 'participant-1', shares: 1 }],
    splitMode: 'EVENLY',
    isReimbursement: false,
    documents: [],
    recurrenceRule: 'NONE',
  } as unknown as ExpenseFormValues

  const existingExpense = {
    id: 'expense-1',
    groupId: 'group-1',
    title: 'Dinner',
    expenseDate: expenseValues.expenseDate,
    recurrenceRule: 'NONE',
    paidFor: [{ expenseId: 'expense-1', participantId: 'participant-1' }],
    documents: [],
    recurringExpenseLink: null,
  }

  // A transaction client whose calls are recorded separately from `prisma`,
  // so the tests can tell what ran inside the transaction.
  function mockTransaction(count: number, groupExists = true) {
    const tx = {
      group: {
        updateMany: jest.fn().mockResolvedValue({ count }),
        findUnique: jest
          .fn()
          .mockResolvedValue(groupExists ? { id: 'group-1' } : null),
      },
      activity: { create: jest.fn() },
    }
    jest
      .mocked(prisma.$transaction)
      .mockImplementation((async (callback: (tx: unknown) => unknown) =>
        callback(tx)) as never)
    return tx
  }

  const preconditionFailed = expect.objectContaining({
    code: 'PRECONDITION_FAILED',
  })

  beforeEach(() => jest.clearAllMocks())

  describe('closeGroup (U1)', () => {
    it('sets closedAt only on an open group and logs CLOSE_GROUP in the same transaction', async () => {
      const tx = mockTransaction(1)

      await closeGroup('group-1', 'participant-1')

      expect(tx.group.updateMany).toHaveBeenCalledWith({
        where: { id: 'group-1', closedAt: null },
        data: { closedAt: expect.any(Date) },
      })
      expect(tx.activity.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          groupId: 'group-1',
          activityType: 'CLOSE_GROUP',
          participantId: 'participant-1',
        }),
      })
      expect(prisma.activity.create).not.toHaveBeenCalled()
    })

    it('rejects a group that is already closed and logs nothing', async () => {
      const tx = mockTransaction(0)

      await expect(closeGroup('group-1')).rejects.toThrow(preconditionFailed)
      expect(tx.activity.create).not.toHaveBeenCalled()
    })

    it('reports an unknown group as NOT_FOUND', async () => {
      mockTransaction(0, false)

      await expect(closeGroup('missing')).rejects.toThrow(
        expect.objectContaining({ code: 'NOT_FOUND' }),
      )
    })
  })

  describe('reopenGroup (U2)', () => {
    it('clears closedAt only on a closed group and logs REOPEN_GROUP in the same transaction', async () => {
      const tx = mockTransaction(1)

      await reopenGroup('group-1')

      expect(tx.group.updateMany).toHaveBeenCalledWith({
        where: { id: 'group-1', closedAt: { not: null } },
        data: { closedAt: null },
      })
      expect(tx.activity.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ activityType: 'REOPEN_GROUP' }),
      })
    })

    it('rejects a group that is already open and logs nothing', async () => {
      const tx = mockTransaction(0)

      await expect(reopenGroup('group-1')).rejects.toThrow(preconditionFailed)
      expect(tx.activity.create).not.toHaveBeenCalled()
    })
  })

  it('createExpense on a closed group writes nothing (U3)', async () => {
    jest.mocked(prisma.group.findUnique).mockResolvedValue(closedGroup as never)

    await expect(createExpense(expenseValues, 'group-1')).rejects.toThrow(
      new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: GROUP_CLOSED_MESSAGE,
      }),
    )
    expect(prisma.activity.create).not.toHaveBeenCalled()
    expect(prisma.expense.create).not.toHaveBeenCalled()
  })

  describe('updateExpense and deleteExpense on a closed group (U4)', () => {
    beforeEach(() => {
      jest
        .mocked(prisma.group.findUnique)
        .mockResolvedValue(closedGroup as never)
      jest
        .mocked(prisma.expense.findUnique)
        .mockResolvedValue(existingExpense as never)
    })

    it('updateExpense writes nothing', async () => {
      await expect(
        updateExpense('group-1', 'expense-1', expenseValues),
      ).rejects.toThrow(preconditionFailed)
      expect(prisma.activity.create).not.toHaveBeenCalled()
      expect(prisma.expense.update).not.toHaveBeenCalled()
    })

    it('deleteExpense writes nothing', async () => {
      await expect(deleteExpense('group-1', 'expense-1')).rejects.toThrow(
        preconditionFailed,
      )
      expect(prisma.activity.create).not.toHaveBeenCalled()
      expect(prisma.expense.delete).not.toHaveBeenCalled()
    })
  })

  describe('an expense from another group (U5)', () => {
    beforeEach(() => {
      jest.mocked(prisma.group.findUnique).mockResolvedValue(openGroup as never)
      jest
        .mocked(prisma.expense.findUnique)
        .mockResolvedValue({ ...existingExpense, groupId: 'group-2' } as never)
    })

    it.each([
      [
        'updateExpense',
        () => updateExpense('group-1', 'expense-1', expenseValues),
      ],
      ['deleteExpense', () => deleteExpense('group-1', 'expense-1')],
    ])('%s rejects it as NOT_FOUND and writes nothing', async (_, call) => {
      await expect(call()).rejects.toThrow(
        expect.objectContaining({ code: 'NOT_FOUND' }),
      )
      expect(prisma.activity.create).not.toHaveBeenCalled()
      expect(prisma.expense.update).not.toHaveBeenCalled()
      expect(prisma.expense.delete).not.toHaveBeenCalled()
    })
  })

  describe('updateGroup removing a participant with expenses (U6)', () => {
    // Keeps participant-1 and drops participant-2.
    const groupValues = {
      name: 'Trip',
      currency: '$',
      currencyCode: 'USD',
      participants: [{ id: 'participant-1', name: 'Ann' }],
    } as GroupFormValues

    beforeEach(() => jest.mocked(prisma.expense.count).mockResolvedValue(2))

    it('is rejected on a closed group', async () => {
      jest
        .mocked(prisma.group.findUnique)
        .mockResolvedValue(closedGroup as never)

      await expect(updateGroup('group-1', groupValues)).rejects.toThrow(
        preconditionFailed,
      )
      expect(prisma.expense.count).toHaveBeenCalledWith({
        where: expect.objectContaining({ groupId: 'group-1' }),
      })
      expect(prisma.activity.create).not.toHaveBeenCalled()
      expect(prisma.group.update).not.toHaveBeenCalled()
    })

    it('still works on an open group', async () => {
      jest.mocked(prisma.group.findUnique).mockResolvedValue(openGroup as never)

      await updateGroup('group-1', groupValues)

      expect(prisma.expense.count).not.toHaveBeenCalled()
      expect(prisma.group.update).toHaveBeenCalledTimes(1)
    })
  })

  it('createExpense on an open group still creates the expense (U7)', async () => {
    jest.mocked(prisma.group.findUnique).mockResolvedValue(openGroup as never)

    await createExpense(expenseValues, 'group-1')

    expect(prisma.activity.create).toHaveBeenCalledTimes(1)
    expect(prisma.expense.create).toHaveBeenCalledTimes(1)
  })

  it('creates no recurring occurrences for closed groups (U8)', async () => {
    jest.mocked(prisma.recurringExpenseLink.findMany).mockResolvedValue([])
    jest.mocked(prisma.expense.findMany).mockResolvedValue([])

    await getGroupExpenses('group-1')

    expect(prisma.recurringExpenseLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          currentFrameExpense: { group: { closedAt: null } },
        }),
      }),
    )
  })

  it('groups.expenses.create rejects a closed group with PRECONDITION_FAILED (U9)', async () => {
    jest.mocked(prisma.group.findUnique).mockResolvedValue(closedGroup as never)
    const caller = appRouter.createCaller({})

    await expect(
      caller.groups.expenses.create({
        groupId: 'group-1',
        expenseFormValues: {
          ...expenseValues,
          originalCurrency: null,
          saveDefaultSplittingOptions: false,
        },
      }),
    ).rejects.toThrow(
      expect.objectContaining({
        code: 'PRECONDITION_FAILED',
        message: GROUP_CLOSED_MESSAGE,
      }),
    )
    expect(prisma.expense.create).not.toHaveBeenCalled()
  })
})
