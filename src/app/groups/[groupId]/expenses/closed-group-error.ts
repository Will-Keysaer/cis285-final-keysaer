import { TRPCClientError } from '@trpc/client'

/** True if the server rejected a change because the group is closed. */
export function isGroupClosedError(
  error: unknown,
): error is TRPCClientError<never> {
  return (
    error instanceof TRPCClientError &&
    error.data?.code === 'PRECONDITION_FAILED'
  )
}
