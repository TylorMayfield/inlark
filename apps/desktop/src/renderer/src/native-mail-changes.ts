import type { NativeBody, NativeConversation, NativeList, NativeMessage } from './jmap-native'

export type NativeMessageChange =
  | { read: boolean }
  | { starred: boolean }
  | { archive: true; folderId: string }
  | { trash: true; folderId: string }
export type NativePendingChange = {
  id: number
  accountId: string
  emailId: string
  threadId: string
  change: NativeMessageChange
  conversation?: { threadId: string; folderId: string }
  /** Marking an opened message as read. It never holds up something the user asks for. */
  quiet?: boolean
}

export function projectNativeChange<T>(
  key: readonly unknown[],
  data: T,
  pending: Omit<NativePendingChange, 'id' | 'threadId'>,
): T {
  if (!data || key[0] !== 'native-mail' || key[1] !== 'gmail' || key[2] !== pending.accountId)
    return data
  const { emailId, change, conversation } = pending
  const matches = (message: NativeMessage, folderId?: unknown) => {
    // Changing one message cannot establish the state or folder membership
    // of every other member represented by an aggregate conversation row.
    if (folderId !== undefined && !conversation && (message.threadSize ?? 0) > 1) return false
    return (
      message.id === emailId ||
      (!!conversation &&
        folderId === conversation.folderId &&
        message.threadId === conversation.threadId)
    )
  }
  const update = <M extends NativeMessage>(message: M, folderId?: unknown): M => {
    if (!matches(message, folderId)) return message
    if ('read' in change)
      return { ...message, keywords: { ...message.keywords, $seen: change.read } }
    if ('starred' in change)
      return { ...message, keywords: { ...message.keywords, $flagged: change.starred } }
    return message
  }
  if (key[3] === 'message') return update(data as unknown as NativeBody) as T
  if (key[3] === 'conversation') {
    const history = data as unknown as NativeConversation
    return { ...history, messages: history.messages.map((message) => update(message)) } as T
  }
  if (key[3] !== 'list') return data
  const page = data as unknown as NativeList
  const remove = ('archive' in change || 'trash' in change) && key[4] === change.folderId
  const emails = remove
    ? page.emails.filter((message) => !matches(message, key[4]))
    : page.emails.map((message) => update(message, key[4]))
  return {
    ...page,
    emails,
    total:
      remove && page.total != null
        ? Math.max(0, page.total - (page.emails.length - emails.length))
        : page.total,
  } as T
}

/** An overlay on server data: refreshes cannot undo it, and rollback never restores old snapshots. */
export class NativeMailChanges {
  private pending: readonly NativePendingChange[] = []
  private sequence = 0
  private listeners = new Set<() => void>()

  getSnapshot = () => this.pending
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  isBusy = (accountId: string, message: NativeMessage) =>
    this.pending.some(
      (entry) =>
        !entry.quiet &&
        entry.accountId === accountId &&
        (entry.emailId === message.id || entry.threadId === message.threadId),
    )

  begin(input: Omit<NativePendingChange, 'id'>) {
    if (
      this.isBusy(input.accountId, {
        id: input.emailId,
        threadId: input.threadId,
        hasAttachment: false,
      })
    )
      return undefined
    const id = ++this.sequence
    this.pending = [...this.pending, { ...input, id }]
    this.changed()
    return id
  }

  /** Publish the whole selection at once, before the bounded network queue starts. */
  beginBatch(inputs: readonly Omit<NativePendingChange, 'id'>[]) {
    const admitted: NativePendingChange[] = []
    const ids = inputs.map((input) => {
      const conflict = admitted.some(
        (entry) =>
          entry.accountId === input.accountId &&
          (entry.emailId === input.emailId ||
            (entry.threadId === input.threadId && (!!entry.conversation || !!input.conversation))),
      )
      if (
        conflict ||
        this.isBusy(input.accountId, {
          id: input.emailId,
          threadId: input.threadId,
          hasAttachment: false,
        })
      )
        return undefined
      const id = ++this.sequence
      admitted.push({ ...input, id })
      return id
    })
    this.pending = [...this.pending, ...admitted]
    this.changed()
    return ids
  }

  end(id: number) {
    this.pending = this.pending.filter((entry) => entry.id !== id)
    this.changed()
  }

  project<T>(key: readonly unknown[], data: T): T {
    return this.pending.reduce((value, entry) => projectNativeChange(key, value, entry), data)
  }

  private changed() {
    for (const listener of this.listeners) listener()
  }
}
