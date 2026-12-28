import type { SenderBundle } from '../inbox/importance'
import './catch-up.css'

export function Key({ children }: { children: string }) {
  return (
    <kbd aria-hidden className="catch-up-key">
      {children}
    </kbd>
  )
}

/** The inbox's one line about newsletters. They wait here until the user feels like reading. */
export function CatchUpEntry({
  newsletters,
  open,
}: {
  newsletters: readonly SenderBundle[]
  open: () => void
}) {
  const messages = newsletters.flatMap((bundle) => bundle.messages)
  const unread = messages.filter((message) => message.keywords && !message.keywords.$seen)
  const count = unread.length || messages.length
  // One from each sender says more about what is waiting than three from the same one.
  const subjects = [
    ...new Set(
      newsletters.flatMap((bundle) => {
        const shown = unread.length
          ? bundle.messages.find((message) => message.keywords && !message.keywords.$seen)
          : bundle.messages[0]
        return shown?.subject ? [shown.subject] : []
      }),
    ),
  ].slice(0, 3)
  return (
    <section aria-label="Newsletters" className="catch-up-entry" data-mail-motion="catch-up">
      <div className="min-w-0 flex-[1_1_320px]">
        <h3 className="catch-up-entry-title">
          {count.toLocaleString()} {count === 1 ? 'newsletter' : 'newsletters'}{' '}
          {unread.length ? 'to catch up on' : 'you’ve already read'}
        </h3>
        {subjects.length > 0 && (
          <p className="mt-1 text-[14px] leading-normal text-muted">
            {subjects.join(', ')}
            {count > subjects.length ? ', and more' : ''}
          </p>
        )}
      </div>
      <button
        type="button"
        data-mail-bundle="catch-up"
        aria-keyshortcuts="C"
        className="catch-up-button"
        onClick={open}
      >
        Catch up <Key>C</Key>
      </button>
    </section>
  )
}
