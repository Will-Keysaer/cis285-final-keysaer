'use client'

import { useToast } from '@/components/ui/use-toast'
import { RuntimeFeatureFlags } from '@/lib/featureFlags'
import { trpc } from '@/trpc/client'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { isGroupClosedError } from './closed-group-error'
import { ExpenseForm } from './expense-form'

export function EditExpenseForm({
  groupId,
  expenseId,
  runtimeFeatureFlags,
}: {
  groupId: string
  expenseId: string
  runtimeFeatureFlags: RuntimeFeatureFlags
}) {
  const { data: groupData } = trpc.groups.get.useQuery({ groupId })
  const group = groupData?.group

  const { data: categoriesData } = trpc.categories.list.useQuery()
  const categories = categoriesData?.categories

  const { data: expenseData } = trpc.groups.expenses.get.useQuery({
    groupId,
    expenseId,
  })
  const expense = expenseData?.expense

  const { mutateAsync: updateExpenseMutateAsync } =
    trpc.groups.expenses.update.useMutation()
  const { mutateAsync: deleteExpenseMutateAsync } =
    trpc.groups.expenses.delete.useMutation()

  const utils = trpc.useUtils()
  const router = useRouter()
  const { toast } = useToast()
  const t = useTranslations('CloseGroup')

  // Runs a mutation; if the group was closed meanwhile (e.g. in another tab),
  // shows the server's message, stays on the page and returns false.
  const runUnlessClosed = async (mutation: () => Promise<unknown>) => {
    try {
      await mutation()
      return true
    } catch (error) {
      if (!isGroupClosedError(error)) throw error
      toast({
        title: t('errorTitle'),
        description: error.message,
        variant: 'destructive',
      })
      await utils.groups.get.invalidate({ groupId })
      return false
    }
  }

  if (!group || !categories || !expense) return null

  return (
    <ExpenseForm
      group={group}
      expense={expense}
      categories={categories}
      onSubmit={async (expenseFormValues, participantId) => {
        const saved = await runUnlessClosed(() =>
          updateExpenseMutateAsync({
            expenseId,
            groupId,
            expenseFormValues,
            participantId,
          }),
        )
        if (!saved) return
        utils.groups.expenses.invalidate()
        utils.groups.stats.invalidate()
        router.push(`/groups/${group.id}`)
      }}
      onDelete={async (participantId) => {
        const deleted = await runUnlessClosed(() =>
          deleteExpenseMutateAsync({
            expenseId,
            groupId,
            participantId,
          }),
        )
        if (!deleted) return
        utils.groups.expenses.invalidate()
        utils.groups.stats.invalidate()
        router.push(`/groups/${group.id}`)
      }}
      runtimeFeatureFlags={runtimeFeatureFlags}
    />
  )
}
