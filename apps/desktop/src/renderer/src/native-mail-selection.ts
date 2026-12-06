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
      } catch {
        failed.add(item.id)
      } finally {
        release()
      }
      progress?.(++completed)
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, messages.length) }, worker))
  return { succeeded, failed }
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
  const labels: Record<BulkMailAction, string> = {
    archive: 'Archive',
    trash: 'Move to Trash',
    read: 'Mark as read',
    unread: 'Mark as unread',
    star: 'Add star',
    unstar: 'Remove star',
  }
  return [
    confirmed,
    failed ? `${labels[action]} paused for ${failed} ${noun}${failed === 1 ? '' : 's'}.` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/** A missing response is not proof that the server rejected the change. */
export function mailChangeCheckDetail(action: BulkMailAction, count: number) {
  const outcomes: Record<BulkMailAction, string> = {
    archive: 'archived',
    trash: 'in Trash',
    read: 'marked as read',
    unread: 'marked as unread',
    star: 'starred',
    unstar: 'unstarred',
  }
  return `${count === 1 ? 'This may' : 'These may'} already be ${outcomes[action]}. Refresh mail to check before trying again.`
}
