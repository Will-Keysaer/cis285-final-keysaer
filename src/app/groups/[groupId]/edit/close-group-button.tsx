'use client'

import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { useToast } from '@/components/ui/use-toast'
import { useActiveUser } from '@/lib/hooks'
import { trpc } from '@/trpc/client'
import { Loader2, Lock, LockOpen } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { useCurrentGroup } from '../current-group-context'

export function CloseGroupButton() {
  const { group, groupId } = useCurrentGroup()
  const t = useTranslations('CloseGroup')
  const { toast } = useToast()
  const activeUserId = useActiveUser(groupId)
  const close = trpc.groups.close.useMutation()
  const reopen = trpc.groups.reopen.useMutation()
  const utils = trpc.useUtils()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)

  if (!group) return null
  const isClosed = !!group.closedAt

  const run = async (mutation: typeof close | typeof reopen) => {
    setIsSubmitting(true)
    try {
      await mutation.mutateAsync({
        groupId,
        participantId: activeUserId ?? undefined,
      })
    } catch {
      toast({
        title: t('ErrorToast.title'),
        description: t('ErrorToast.description'),
        variant: 'destructive',
      })
    } finally {
      await utils.groups.invalidate()
      setIsSubmitting(false)
      setConfirmOpen(false)
    }
  }

  return (
    <Card className="mt-8" data-testid="close-group-card">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>
          {isClosed ? t('closedDescription') : t('description')}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isClosed ? (
          <Button
            variant="outline"
            onClick={() => run(reopen)}
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <LockOpen className="w-4 h-4 mr-2" />
            )}
            {t('reopen')}
          </Button>
        ) : (
          <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
            <DialogTrigger asChild>
              <Button variant="outline">
                <Lock className="w-4 h-4 mr-2" />
                {t('close')}
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogTitle>{t('confirmTitle')}</DialogTitle>
              <DialogDescription>{t('confirmDescription')}</DialogDescription>
              <DialogFooter className="flex flex-col gap-2">
                <Button onClick={() => run(close)} disabled={isSubmitting}>
                  {isSubmitting && (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  )}
                  {t('close')}
                </Button>
                <DialogClose asChild>
                  <Button variant="secondary">{t('cancel')}</Button>
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </CardContent>
    </Card>
  )
}
