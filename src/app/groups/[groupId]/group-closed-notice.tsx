'use client'

import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { useToast } from '@/components/ui/use-toast'
import { useActiveUser } from '@/lib/hooks'
import { formatDate } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import { Loader2, Lock } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { useCurrentGroup } from './current-group-context'

export const GroupClosedNotice = () => {
  const { group, groupId } = useCurrentGroup()
  const t = useTranslations('GroupClosedNotice')
  const locale = useLocale()
  const { toast } = useToast()
  const activeUserId = useActiveUser(groupId)
  const { mutateAsync } = trpc.groups.reopen.useMutation()
  const utils = trpc.useUtils()
  const [isReopening, setIsReopening] = useState(false)

  if (!group?.closedAt) return null

  const reopen = async () => {
    setIsReopening(true)
    try {
      await mutateAsync({
        groupId: group.id,
        participantId: activeUserId ?? undefined,
      })
    } catch {
      toast({
        title: t('ErrorToast.title'),
        description: t('ErrorToast.description'),
        variant: 'destructive',
      })
    } finally {
      // Refresh either way: a failure usually means another tab reopened it.
      await utils.groups.invalidate()
      setIsReopening(false)
    }
  }

  return (
    <Card className="mb-4 border-amber-600" data-testid="group-closed-notice">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-amber-700 dark:text-amber-500">
          <Lock className="w-4 h-4" />
          {t('title')}
        </CardTitle>
        <CardDescription>
          {t('description', {
            date: formatDate(group.closedAt, locale, { dateStyle: 'long' }),
          })}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" onClick={reopen} disabled={isReopening}>
          {isReopening && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
          {t('reopen')}
        </Button>
      </CardContent>
    </Card>
  )
}
