import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { MessageAction } from '../../NativeMessageRow'
import { nativeMailScope } from '../../native-mail-cache'
import type { NativeMessageChange } from '../../native-mail-changes'
import {
  bulkMailResult,
  mailChangeCheckDetail,
  runMailBatch,
  type BulkMailAction,
} from '../../native-mail-selection'
import type { NativeBody, NativeFolder, NativeMailProvider, NativeMessage } from '../contracts'
import { commitNativeMailChange, nativeMessageTarget } from '../mutations'
import { useNativeMailCache, useNativeMailServices } from '../runtime'
import type { MailSelection } from './useMailSelection'
import type { useMessageFocus } from './useMessageFocus'

/** Owns optimistic mutation lifecycles and activity reporting; navigation is supplied as commands. */
export function useMailActions({
  accountId,
  provider,
  writable,
  queryFolder,
  activeFolder,
  folders,
  body,
  entries,
  selected,
  selection,
  canArchive,
  disconnectingNow,
  messageFocus,
  setSelected,
  setNotice,
  prepareRemoval,
}: {
  accountId: string
  provider: NativeMailProvider
  writable: boolean
  queryFolder: string
  activeFolder?: NativeFolder
  folders: NativeFolder[]
  body?: NativeBody
  entries: NativeMessage[]
  selected: string
  selection: MailSelection
  disconnectingNow: RefObject<boolean>
  messageFocus: ReturnType<typeof useMessageFocus>
  setSelected: Dispatch<SetStateAction<string>>
  setNotice: (text: string) => void
  canArchive: boolean
  prepareRemoval: (keys: Iterable<string>) => void
}) {
  const mailCache = useNativeMailCache()
  const { gmail } = useNativeMailServices()
  const { checkedEntries } = selection
  const selectedItem = entries.find((item) => item.id === selected)
  const message = { value: body }
  async function changeSelection(action: BulkMailAction) {
    if (
      !checkedEntries.length ||
      provider !== 'gmail' ||
      !writable ||
      disconnectingNow.current ||
      selection.isBusy() ||
      mailCache.changes.getSnapshot().length > 0 ||
      (action === 'archive' && !canArchive) ||
      (action === 'trash' && activeFolder?.role === 'trash')
    )
      return
    const transaction = selection.beginBulk()
    if (!transaction) return
    const { targets } = transaction
    const verbs: Record<BulkMailAction, string> = {
      archive: 'Archiving',
      trash: 'Moving to Trash',
      read: 'Marking as read',
      unread: 'Marking as unread',
      star: 'Starring',
      unstar: 'Removing stars',
    }
    const activityId = mailCache.activity.start({
      accountId,
      text: `${verbs[action]} ${targets.length} conversations…`,
      detail: 'Waiting for Gmail to confirm.',
    })
    const changes = targets.map((item) => {
      const grouped = (item.threadSize ?? 0) > 1
      const group = grouped ? { threadId: item.threadId, folderId: queryFolder } : undefined
      const change: NativeMessageChange =
        action === 'archive'
          ? { archive: true, folderId: queryFolder }
          : action === 'trash'
            ? { trash: true, folderId: queryFolder }
            : action === 'read' || action === 'unread'
              ? { read: action === 'read' }
              : { starred: action === 'star' }
      return { accountId, emailId: item.id, threadId: item.threadId, change, conversation: group }
    })
    if (action === 'archive' || action === 'trash') prepareRemoval(targets.map((item) => item.id))
    const pendingIds = mailCache.changes.beginBatch(changes)
    const prepared = new Map(
      targets.map((item, index) => [item.id, { ...changes[index], pendingId: pendingIds[index] }]),
    )
    if (action === 'archive' || action === 'trash')
      setSelected((current) => (targets.some((item) => item.id === current) ? '' : current))
    try {
      const result = await runMailBatch(
        targets,
        async (item) => {
          const { pendingId, change, conversation: group } = prepared.get(item.id)!
          if (pendingId === undefined) throw new Error('Conversation is already updating')
          try {
            await commitNativeMailChange(mailCache, gmail, {
              accountId,
              emailId: item.id,
              threadId: item.threadId,
              change,
              conversation: group,
            })
          } finally {
            mailCache.changes.end(pendingId)
          }
        },
        (completed) =>
          mailCache.activity.finish(activityId, {
            state: 'pending',
            text: `${verbs[action]} · ${completed} of ${targets.length}`,
            detail: 'Waiting for Gmail to confirm.',
          }),
      )
      if (transaction.isCurrent()) {
        transaction.complete(result.failed)
        if (action === 'archive' || action === 'trash')
          setSelected((current) => (result.succeeded.has(current) ? '' : current))
      }
      mailCache.activity.finish(activityId, {
        state: result.failed.size ? 'error' : 'success',
        text: bulkMailResult(action, result.succeeded.size, result.failed.size),
        detail: result.failed.size
          ? mailChangeCheckDetail(action, result.failed.size)
          : 'Confirmed by Gmail.',
        affectedSubjects: targets
          .filter((item) => result.failed.has(item.id))
          .map((item) => item.subject || '(No subject)'),
      })
    } catch {
      mailCache.activity.finish(activityId, {
        state: 'error',
        text: 'Mail updates paused.',
        detail: mailChangeCheckDetail(action, targets.length),
        affectedSubjects: targets.map((item) => item.subject || '(No subject)'),
      })
    } finally {
      for (const id of pendingIds) if (id !== undefined) mailCache.changes.end(id)
      transaction.release()
      void mailCache.client.invalidateQueries({ queryKey: nativeMailScope(provider, accountId) })
    }
  }

  async function changeMessage(action: MessageAction, row?: NativeMessage, originFolder?: string) {
    const source = row ?? message.value
    if (
      !source ||
      (!row && !selected) ||
      provider !== 'gmail' ||
      !writable ||
      disconnectingNow.current ||
      selection.isBusy()
    )
      return
    const mutationFolder = originFolder ?? queryFolder
    const target = nativeMessageTarget(source, mutationFolder, row ?? selectedItem)
    if (mailCache.changes.isBusy(accountId, { ...source, threadId: target.threadId })) return
    const archiveAllowed = originFolder
      ? folders.some((item) => item.id === originFolder && item.role === 'inbox')
      : canArchive
    if (action === 'archive' && (!archiveAllowed || (!row && !selectedItem))) return
    if (action === 'trash' && folders.find((item) => item.id === mutationFolder)?.role === 'trash')
      return
    const id = source.id
    const read = !source.keywords?.$seen
    const starred = !source.keywords?.$flagged
    const resultAction =
      action === 'star'
        ? starred
          ? 'star'
          : 'unstar'
        : action === 'read'
          ? read
            ? 'read'
            : 'unread'
          : action
    const group = target.conversation
    const grouped = !!group
    const noun = grouped ? 'Conversation' : 'Message'
    messageFocus.capture(id)
    const change: NativeMessageChange =
      action === 'archive'
        ? { archive: true, folderId: mutationFolder }
        : action === 'trash'
          ? { trash: true, folderId: mutationFolder }
          : action === 'star'
            ? { starred }
            : { read }
    if (action === 'archive' || action === 'trash')
      prepareRemoval(
        entries
          .filter((item) => item.id === id || (grouped && item.threadId === target.threadId))
          .map((item) => item.id),
      )
    const pendingId = mailCache.changes.begin({
      accountId,
      ...target,
      change,
    })
    if (pendingId === undefined) return
    setNotice('')
    const activityId = mailCache.activity.start({
      accountId,
      subject: source.subject || '(No subject)',
      text:
        action === 'archive'
          ? `Archiving ${noun.toLowerCase()}…`
          : action === 'trash'
            ? 'Moving to Trash…'
            : action === 'star'
              ? starred
                ? 'Adding star…'
                : 'Removing star…'
              : read
                ? 'Marking as read…'
                : 'Marking as unread…',
      detail: 'Waiting for Gmail to confirm.',
    })
    if (action === 'archive' || action === 'trash')
      setSelected((current) =>
        current === id || (group && selectedItem?.threadId === target.threadId) ? '' : current,
      )
    try {
      await commitNativeMailChange(mailCache, gmail, {
        accountId,
        ...target,
        change,
      })
      mailCache.activity.finish(activityId, {
        state: 'success',
        detail: 'Confirmed by Gmail.',
        text:
          action === 'archive'
            ? `${noun} archived. You can find it in All Mail.`
            : action === 'trash'
              ? `${noun} moved to Trash.`
              : action === 'star'
                ? starred
                  ? 'Star added.'
                  : 'Star removed.'
                : read
                  ? 'Marked as read.'
                  : 'Marked as unread.',
      })
    } catch {
      mailCache.activity.finish(activityId, {
        state: 'error',
        text: bulkMailResult(resultAction, 0, 1, grouped ? 'conversation' : 'message'),
        detail: mailChangeCheckDetail(resultAction, 1),
      })
    } finally {
      mailCache.changes.end(pendingId)
      // Refresh the original account even if navigation moved on while Gmail was working.
      void mailCache.client.invalidateQueries({ queryKey: nativeMailScope(provider, accountId) })
    }
  }
  return { changeSelection, changeMessage }
}
