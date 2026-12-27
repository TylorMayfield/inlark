import { memo, type ReactNode, type RefObject } from 'react'
import {
  NativeMessageRow,
  type MessageRowActions,
  type MessageRowSelection,
} from '../../NativeMessageRow'
import type { NativeMessage } from '../contracts'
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
  urgent,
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
  reason?: string
  urgent?: boolean
  accountId: string
  /** Redraws every row when the account or page changes. */
  scope: string
  /** Redraws every row at midnight, when times become dates. */
  day: string
}) {
  return (
    <NativeMessageRow
      item={item}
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
        reason && (
          <ImportanceLine accountId={accountId} message={item} reason={{ label: reason, urgent }} />
        )
      }
      unsubscribe={commands.current.unsubscribe(item)}
    />
  )
})
