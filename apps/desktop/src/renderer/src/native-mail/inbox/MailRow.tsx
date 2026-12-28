import { memo, type ReactNode, type RefObject } from 'react'
import {
  NativeMessageRow,
  type MessageRowActions,
  type MessageRowSelection,
} from '../../NativeMessageRow'
import type { NativeMessage } from '../contracts'
import { AccountBadge } from '../accounts/AccountBadge'
import { Marked, MatchLine } from '../search/MatchLine'
import type { ImportanceReason } from './importance'
import { ImportanceLine } from './ImportantInbox'

/** The list's current commands. Rows call through this, so a row that did not redraw stays right. */
export type MailRowCommands = {
  choose: (id: string) => void
  actions?: MessageRowActions
  selection: (item: NativeMessage) => MessageRowSelection
  unsubscribe: (item: NativeMessage) => ReactNode
}

/**
 * Opening, selecting or refreshing mail redraws the workspace several times. Everything a row
 * shows is a plain prop here, so only the rows whose own state changed are drawn again.
 */
export const MailRow = memo(function MailRow({
  item,
  picked,
  checked,
  selecting,
  selectionBusy,
  writable,
  busy,
  canArchive,
  canTrash,
  commands,
  reason,
  words,
  own,
  accountId,
}: {
  item: NativeMessage
  picked: boolean
  checked: boolean
  selecting: boolean
  selectionBusy: boolean
  writable: boolean
  busy: boolean
  canArchive: boolean
  canTrash: boolean
  commands: RefObject<MailRowCommands>
  /** Why the row comes first, as plain text so an unchanged row is not drawn again. */
  reason?: ImportanceReason
  /** The searched words, joined by line breaks, in a list of results. */
  words?: string
  /** The account's own address, so mail the user sent names who it went to. */
  own?: string
  accountId: string
  /** Redraws every row when the account or page changes. */
  scope: string
  /** Redraws every row at midnight, when times become dates. */
  day: string
}) {
  const wordList = words ? words.split('\n') : []
  return (
    <NativeMessageRow
      item={item}
      own={own}
      account={<AccountBadge of={item.id} />}
      mark={wordList.length ? (text) => <Marked text={text} words={wordList} /> : undefined}
      picked={picked}
      choose={() => commands.current.choose(item.id)}
      actions={
        writable
          ? {
              busy,
              canArchive,
              canTrash,
              run: (action, message) => commands.current.actions?.run(action, message),
              contextMenu: (message) => commands.current.actions?.contextMenu?.(message) ?? [],
            }
          : undefined
      }
      selection={{
        checked,
        active: selecting,
        busy: selectionBusy,
        toggle: (range) => commands.current.selection(item).toggle(range),
        anchor: () => commands.current.selection(item).anchor(),
      }}
      detail={
        reason ? (
          <ImportanceLine accountId={accountId} message={item} reason={reason} />
        ) : words === undefined ? undefined : (
          <MatchLine accountId={accountId} message={item} words={wordList} />
        )
      }
      unsubscribe={commands.current.unsubscribe(item)}
    />
  )
})
