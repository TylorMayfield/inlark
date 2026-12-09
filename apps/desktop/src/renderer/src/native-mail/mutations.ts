import { updateNativeMessage, type NativeMailCache } from '../native-mail-cache'
import type { NativePendingChange } from '../native-mail-changes'
import type { NativeGmailClient, NativeMessage, UndoReceipt } from './contracts'

type MutationClient = Pick<NativeGmailClient, 'archive' | 'trash' | 'setRead' | 'setStarred'>

/** Message bodies have folder-local thread IDs; grouped list rows carry the Gmail thread ID. */
export function nativeMessageTarget(source: NativeMessage, folderId: string, row?: NativeMessage) {
  const anchor = row?.id === source.id ? row : source
  return {
    emailId: source.id,
    threadId: anchor.threadId,
    conversation:
      (anchor.threadSize ?? 0) > 1 ? { threadId: anchor.threadId, folderId } : undefined,
  }
}

/**
 * Writes through the provider port and commits cached server data only after confirmation.
 * Both row actions and bulk actions use the same protocol and reconciliation path.
 * The caller owns the optimistic overlay, selection, focus, progress and notifications.
 */
export async function commitNativeMailChange(
  cache: NativeMailCache,
  client: MutationClient,
  input: Omit<NativePendingChange, 'id'>,
) {
  const { accountId, emailId, change, conversation } = input
  const grouped = !!conversation
  let receipt: UndoReceipt | null = null
  if ('archive' in change) receipt = await client.archive(accountId, emailId, grouped)
  else if ('trash' in change) receipt = await client.trash(accountId, emailId, grouped)
  else if ('read' in change) await client.setRead(accountId, emailId, change.read, grouped)
  else await client.setStarred(accountId, emailId, change.starred, grouped)
  await updateNativeMessage(cache, accountId, emailId, change, conversation)
  return receipt
}
