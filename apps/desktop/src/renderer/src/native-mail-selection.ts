import type { NativeMessage } from './jmap-native'

export type BulkMailAction = 'archive' | 'trash' | 'read' | 'unread' | 'star' | 'unstar'

/** A batch always uses one explicit state, even when the selection has mixed flags. */
export function selectionActions(messages: readonly NativeMessage[]) {
  return {
    read: messages.some((item) => !item.keywords?.$seen) ? 'read' : 'unread',
    star: messages.every((item) => item.keywords?.$flagged) ? 'unstar' : 'star',
  } as const
}

/** Keep the batch bounded and account for each result without aborting on one failure. */
export async function runMailBatch(
  messages: readonly NativeMessage[],
  run: (item: NativeMessage) => Promise<void>,
  progress?: (completed: number) => void,
) {
  const succeeded = new Set<string>()
  const failed = new Set<string>()
  const errors = new Map<string, unknown>()
  const threads = new Map<string, Promise<void>>()
  let cursor = 0
  let completed = 0
  async function worker() {
    while (cursor < messages.length) {
      const item = messages[cursor++]
      const previous = threads.get(item.threadId)
      let release!: () => void
      const finished = new Promise<void>((resolve) => {
        release = resolve
      })
      threads.set(item.threadId, finished)
      try {
        // Individual-message views can contain several rows from the same thread.
        await previous
        await run(item)
        succeeded.add(item.id)
      } catch (error) {
        failed.add(item.id)
        errors.set(item.id, error)
      } finally {
        release()
      }
      progress?.(++completed)
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, messages.length) }, worker))
  return { succeeded, failed, errors }
}

export function bulkMailResult(
  action: BulkMailAction,
  succeeded: number,
  failed: number,
  noun: 'conversation' | 'message' = 'conversation',
) {
  const verbs: Record<BulkMailAction, string> = {
    archive: 'archived',
    trash: 'moved to Trash',
    read: 'marked as read',
    unread: 'marked as unread',
    star: 'starred',
    unstar: 'unstarred',
  }
  const confirmed = succeeded
    ? `${succeeded} ${noun}${succeeded === 1 ? '' : 's'} ${verbs[action]}.`
    : ''
  const target = `${failed} ${noun}${failed === 1 ? '' : 's'}`
  const failures: Record<BulkMailAction, string> = {
    archive: `Couldn’t archive ${target}.`,
    trash: `Couldn’t move ${target} to Trash.`,
    read: `Couldn’t mark ${target} as read.`,
    unread: `Couldn’t mark ${target} as unread.`,
    star: `Couldn’t star ${target}.`,
    unstar: `Couldn’t unstar ${target}.`,
  }
  return [confirmed, failed ? failures[action] : ''].filter(Boolean).join(' ')
}

/** Keep the provider's reason instead of replacing every failure with a vague pause. */
export function mailChangeErrorDetail(errors: Iterable<unknown>) {
  const reasons = new Set<string>()
  for (const error of errors) {
    const reason = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
    if (reason.trim()) reasons.add(reason.trim())
    if (reasons.size === 3) break
  }
  return [...reasons].join(' ') || 'Gmail couldn’t confirm this change.'
}
