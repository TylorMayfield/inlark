import { Dropdown, IconButton, MenuItem, type ContextMenuEntry } from '@inlark/ui'
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  MailForward,
  MoreHorizontal,
  Reply,
  ReplyAll,
  X,
} from '@inlark/ui/icons'
import type { ReactNode, RefObject } from 'react'
import type { ResponseMode } from '../../mail-actions'

export type ReaderToolbarAction = {
  id: string
  label: string
  icon: ReactNode
  disabled?: boolean
  expanded?: boolean
  controls?: string
  danger?: boolean
  buttonRef?: RefObject<HTMLButtonElement | null>
  onSelect: () => void
}

/** One stable home for the actions on the selected message. */
export function ReaderToolbar({
  ready,
  onRespond,
  actions,
  menu,
  optionsTrigger,
  closeLabel,
  onClose,
  back,
  step,
}: {
  ready: boolean
  onRespond?: (mode: ResponseMode) => void
  actions: ReaderToolbarAction[]
  menu: ContextMenuEntry[]
  optionsTrigger: RefObject<HTMLButtonElement | null>
  closeLabel: string
  onClose: () => void
  /** Where closing returns to, when the message has the screen to itself. */
  back?: string
  /** Neighbouring messages, while the list is covered. */
  step?: { previous?: () => void; next?: () => void }
}) {
  return (
    <div className="reader-toolbar" role="group" aria-label="Message actions">
      <div className="reader-toolbar-main">
        {back && (
          <IconButton label={closeLabel} className="reader-reply reader-back" onClick={onClose}>
            <ArrowLeft size={16} aria-hidden />
            <span>{back}</span>
          </IconButton>
        )}
        {ready && onRespond && (
          <div className="reader-toolbar-group" role="group" aria-label="Respond to message">
            <IconButton
              label="Reply (R)"
              className="reader-reply"
              onClick={() => onRespond('reply')}
            >
              <Reply size={16} aria-hidden />
              <span>Reply</span>
            </IconButton>
            <IconButton
              label="Reply all (A)"
              className="reader-reply"
              onClick={() => onRespond('replyAll')}
            >
              <ReplyAll size={16} aria-hidden />
              <span>Reply all</span>
            </IconButton>
            <IconButton
              label="Forward"
              className="reader-icon"
              onClick={() => onRespond('forward')}
            >
              <MailForward size={16} aria-hidden />
            </IconButton>
          </div>
        )}
        {ready && actions.length > 0 && (
          <div className="reader-toolbar-group" role="group" aria-label="Organize message">
            {actions.map((action) => (
              <IconButton
                key={action.id}
                ref={action.buttonRef}
                label={action.label}
                className={'reader-icon' + (action.danger ? ' reader-trash' : '')}
                disabled={action.disabled}
                aria-expanded={action.expanded}
                aria-controls={action.controls}
                onClick={action.onSelect}
              >
                {action.icon}
              </IconButton>
            ))}
          </div>
        )}
      </div>
      <div className="reader-toolbar-end">
        {ready && (
          <Dropdown
            trigger={
              <IconButton ref={optionsTrigger} label="Message options" className="reader-icon">
                <MoreHorizontal size={18} aria-hidden />
              </IconButton>
            }
          >
            {menu.map((item, index) =>
              'separator' in item ? (
                <div key={index} role="separator" className="my-1 h-px bg-border" />
              ) : (
                <MenuItem
                  key={item.label}
                  disabled={item.disabled}
                  danger={item.danger}
                  onClick={() => void item.onSelect()}
                >
                  {item.icon} {item.label}
                </MenuItem>
              ),
            )}
          </Dropdown>
        )}
        {step && (
          <>
            <IconButton
              label="Previous message (K)"
              className="reader-icon"
              disabled={!step.previous}
              onClick={step.previous}
            >
              <ChevronUp size={16} aria-hidden />
            </IconButton>
            <IconButton
              label="Next message (J)"
              className="reader-icon"
              disabled={!step.next}
              onClick={step.next}
            >
              <ChevronDown size={16} aria-hidden />
            </IconButton>
          </>
        )}
        {!back && (
          <IconButton label={closeLabel} className="reader-icon reader-close" onClick={onClose}>
            <X size={16} aria-hidden />
          </IconButton>
        )}
      </div>
    </div>
  )
}
