import { useId, useState } from 'react'
import { ChevronDown, ChevronRight, MailForward, Reply, X } from '@inlark/ui/icons'
import { IconButton } from '@inlark/ui'
import { NativeMailBody } from './NativeMailBody'
import type { ComposeQuote as Quote } from './compose-quote-format'

/** The original message is readable on demand, without becoming part of the typing surface. */
export function ComposeQuote({ quote, onRemove }: { quote: Quote; onRemove?: () => void }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const Arrow = open ? ChevronDown : ChevronRight
  const Kind = quote.mode === 'forward' ? MailForward : Reply
  return (
    <section className="compose-quote" aria-label="Quoted message" contentEditable={false}>
      <div className="compose-quote-heading">
        <button
          type="button"
          className="compose-quote-toggle"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((value) => !value)}
        >
          <Kind size={15} aria-hidden />
          <span>{quote.mode === 'forward' ? 'Forwarded message' : 'Original message'}</span>
          <Arrow size={14} aria-hidden />
        </button>
        {onRemove && (
          <IconButton
            label="Remove quoted message"
            className="compose-quote-remove"
            onClick={onRemove}
          >
            <X size={13} aria-hidden />
          </IconButton>
        )}
      </div>
      <div id={id} hidden={!open}>
        {open && (
          <div className="compose-quote-content">
            <p className="compose-quote-caption">{quote.header}</p>
            <NativeMailBody html={quote.html} text={quote.text} />
          </div>
        )}
      </div>
    </section>
  )
}
