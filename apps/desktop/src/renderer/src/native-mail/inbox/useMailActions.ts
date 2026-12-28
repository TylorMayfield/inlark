import { useRef, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { MessageAction } from '../../NativeMessageRow'
import { nativeMailScope, recordOpenedMessage } from '../../native-mail-cache'
import type { NativeMessageChange } from '../../native-mail-changes'
import {
  bulkMailResult,
  mailChangeErrorDetail,
  runMailBatch,
  type BulkMailAction,
} from '../../native-mail-selection'
import type {
  NativeBody,
  NativeFolder,
  NativeMailProvider,
  NativeMessage,
  UndoReceipt,
} from '../contracts'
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
  const reading = useRef(new Map<string, Promise<void>>())
  /** Later changes to a message wait for it to be marked as read, so Gmail gets them in order. */
  const afterReading = <T>(threadId: string, run: () => Promise<T>) => {
    const pending = reading.current.get(threadId)
    return pending ? pending.then(run) : run()
  }

  /** Marks a message as read because it was opened. Failing only leaves it unread. */
  function markOpened(
    source: NativeBody,
    /** The row it was opened from, when that is not in the folder on screen. */
    origin?: { row: NativeMessage; folderId: string },
  ) {
    if (provider !== 'gmail' || !writable || disconnectingNow.current) return
    const row = entries.find((item) => item.id === source.id) ?? origin?.row
    const unread = [source, row].some((item) => item?.keywords && !item.keywords.$seen)
    if (!unread) return
    const folderId = row && row === origin?.row ? origin.folderId : queryFolder
    const target = nativeMessageTarget(source, folderId, row)
    const pendingId = mailCache.changes.begin({
      accountId,
      ...target,
      change: { read: true },
      quiet: true,
    })
    if (pendingId === undefined) return
    const done = gmail
      .setRead(accountId, target.emailId, true, !!target.conversation)
      .then(() => recordOpenedMessage(mailCache, accountId, target.emailId, target.conversation))
      .catch(() => {})
      .finally(() => {
        mailCache.changes.end(pendingId)
        if (reading.current.get(target.threadId) === done) reading.current.delete(target.threadId)
      })
    reading.current.set(target.threadId, done)
  }
  /**
   * Offers Undo as soon as the user acts. Pressing it before Gmail confirms waits for the
   * confirmation, then restores whatever actually moved.
   */
  function offerUndo(receipts: Promise<(UndoReceipt | null)[]>) {
    const owner = accountId
    const ownerProvider = provider
    return () => {
      const undoId = mailCache.activity.start({ accountId: owner, text: 'Undoing…' })
      void (async () => {
        const moved = (await receipts).filter((receipt) => receipt !== null)
        if (!moved.length) {
          mailCache.activity.finish(undoId, { state: 'success', text: 'Nothing to undo.' })
          return
        }
        const errors: unknown[] = []
        for (const receipt of moved)
          await gmail.undo(owner, receipt).catch((error: unknown) => errors.push(error))
        mailCache.activity.finish(undoId, {
          state: errors.length ? 'error' : 'success',
          text: errors.length ? 'Could not undo everything.' : 'Undone. Mail restored.',
          detail: errors.length ? mailChangeErrorDetail(errors) : 'Confirmed by Gmail.',
        })
        void mailCache.client.invalidateQueries({
          queryKey: nativeMailScope(ownerProvider, owner),
        })
      })()
    }
  }

  /** Changes the checked conversations, or the given ones, such as a whole group. */
  async function changeSelection(action: BulkMailAction, items?: readonly NativeMessage[]) {
    if (
      !(items ?? checkedEntries).length ||
      provider !== 'gmail' ||
      !writable ||
      disconnectingNow.current ||
      (action === 'archive' && !canArchive) ||
      (action === 'trash' && activeFolder?.role === 'trash')
    )
      return
    const transaction = selection.beginBulk(items)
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
    const removal = action === 'archive' || action === 'trash'
    const receipts: (UndoReceipt | null)[] = []
    let settle = () => {}
    if (removal) {
      const settled = new Promise<void>((resolve) => (settle = resolve))
      mailCache.activity.offerUndo(activityId, offerUndo(settled.then(() => receipts)))
    }
    try {
      const result = await runMailBatch(
        targets,
        async (item) => {
          const { pendingId, change, conversation: group } = prepared.get(item.id)!
          if (pendingId === undefined) throw new Error('Conversation is already updating')
          try {
            receipts.push(
              await afterReading(item.threadId, () =>
                commitNativeMailChange(mailCache, gmail, {
                  accountId,
                  emailId: item.id,
                  threadId: item.threadId,
                  change,
                  conversation: group,
                }),
              ),
            )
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
          ? mailChangeErrorDetail(result.errors.values())
          : 'Confirmed by Gmail.',
        affectedSubjects: targets
          .filter((item) => result.failed.has(item.id))
          .map((item) => item.subject || '(No subject)'),
      })
    } catch (error) {
      mailCache.activity.finish(activityId, {
        state: 'error',
        text: bulkMailResult(action, 0, targets.length),
        detail: mailChangeErrorDetail([error]),
        affectedSubjects: targets.map((item) => item.subject || '(No subject)'),
      })
    } finally {
      settle()
      if (!receipts.some(Boolean)) mailCache.activity.withdrawUndo(activityId)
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
      disconnectingNow.current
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
    const commit = afterReading(target.threadId, () =>
      commitNativeMailChange(mailCache, gmail, { accountId, ...target, change }),
    )
    if (action === 'archive' || action === 'trash')
      mailCache.activity.offerUndo(
        activityId,
        offerUndo(
          commit.then(
            (receipt) => [receipt],
            () => [],
          ),
        ),
      )
    try {
      if (!(await commit)) mailCache.activity.withdrawUndo(activityId)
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
    } catch (error) {
      mailCache.activity.withdrawUndo(activityId)
      mailCache.activity.finish(activityId, {
        state: 'error',
        text: bulkMailResult(resultAction, 0, 1, grouped ? 'conversation' : 'message'),
        detail: mailChangeErrorDetail([error]),
      })
    } finally {
      mailCache.changes.end(pendingId)
      // Refresh the original account even if navigation moved on while Gmail was working.
      void mailCache.client.invalidateQueries({ queryKey: nativeMailScope(provider, accountId) })
    }
  }
  return { changeSelection, changeMessage, markOpened }
}
