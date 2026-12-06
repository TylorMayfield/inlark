import { ArrowUpRight, FileText, SquarePen, X } from '@inlark/ui/icons'
import { gmailDraftSummary } from './gmail-draft-summary'
import type { GmailDraft } from './jmap-native'
import { ContextMenuTarget } from '@inlark/ui'
import { copyContextText } from './ContextMenus'
import { LoadingState } from './LoadingStates'

const button =
  'rounded-md border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium hover:bg-hover focus-visible:outline-2 disabled:opacity-40'
const muted = 'text-xs text-muted'

export function GmailDraftsPanel({
  support,
  failed,
  draft,
  canCompose,
  server,
  reopen,
  retry,
  close,
}: {
  support?: boolean
  failed: boolean
  draft?: GmailDraft | null
  canCompose: boolean
  server?: { open: () => void }
  reopen: () => void
  retry: () => void
  close: () => void
}) {
  const summary = draft && gmailDraftSummary(draft)
  return (
    <section aria-label="Drafts" className="min-h-0 min-w-0 overflow-auto">
      <header className="flex items-start justify-between gap-3 border-b border-border-strong px-5 py-4">
        <div>
          <h2 className="text-lg font-semibold">Drafts</h2>
          <p className={muted + ' mt-1'}>Pick up where you left off.</p>
        </div>
        <button
          type="button"
          aria-label="Close Drafts"
          onClick={close}
          className="rounded-md p-1.5 text-muted hover:bg-hover focus-visible:outline-2"
        >
          <X size={16} aria-hidden />
        </button>
      </header>
      <div className="grid max-w-3xl gap-5 p-5">
        <section aria-label="Drafts on this device" className="grid gap-2">
          <h3 className="text-xs font-semibold text-muted">On this device</h3>
          {failed && draft !== undefined && (
            <p className={muted} role="alert">
              Could not refresh your saved draft. Showing the last saved version.{' '}
              <button type="button" className="underline" onClick={retry}>
                Retry
              </button>
            </p>
          )}
          {failed && draft === undefined ? (
            <div className="grid justify-items-start gap-2 rounded-md border border-border-strong p-3">
              <p className={muted} role="alert">
                Could not read the saved draft. It has not been cleared.
              </p>
              <button type="button" className={button} onClick={retry}>
                Retry
              </button>
            </div>
          ) : support === false ? (
            <p className={muted}>Local draft recovery is available on macOS and Linux.</p>
          ) : draft === undefined ? (
            <LoadingState
              label="Checking for a saved draft"
              className="rounded-md border border-border-strong p-4"
            >
              <div className="grid gap-3">
                <i className="loading-line w-1/3" />
                <i className="loading-line w-2/3" />
              </div>
            </LoadingState>
          ) : summary ? (
            <ContextMenuTarget
              label="Draft actions"
              items={[
                {
                  label: summary.action,
                  icon: <SquarePen size={14} />,
                  disabled: !canCompose,
                  onSelect: reopen,
                },
                {
                  label: 'Copy subject',
                  onSelect: () => copyContextText(draft?.subject || '(No subject)'),
                },
              ]}
            >
              <button
                className="flex w-full min-w-0 items-center gap-3 rounded-md border border-border-strong bg-surface p-3 text-left hover:bg-hover focus-visible:outline-2 disabled:opacity-40"
                onClick={reopen}
                disabled={!canCompose}
                type="button"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                  <FileText size={15} aria-hidden />
                </span>
                <span className="grid min-w-0 flex-1 gap-1">
                  <span className="truncate text-sm font-semibold">{summary.title}</span>
                  <span className={muted + ' truncate'}>{summary.detail}</span>
                </span>
                <span className="shrink-0 text-xs font-medium text-primary">{summary.action}</span>
              </button>
            </ContextMenuTarget>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border-strong p-3">
              <p className={muted}>No draft saved on this device.</p>
              <button
                type="button"
                className={button + ' inline-flex items-center gap-1.5'}
                disabled={!canCompose}
                onClick={reopen}
              >
                <SquarePen size={13} aria-hidden /> New draft
              </button>
            </div>
          )}
        </section>
        {server && (
          <section
            aria-label="Drafts in Gmail"
            className="grid justify-items-start gap-2 border-t border-border pt-4"
          >
            <h3 className="text-xs font-semibold text-muted">In Gmail</h3>
            <p className={muted}>
              Browse drafts saved in Gmail. Edit those in Gmail, not in the local draft editor.
            </p>
            <button
              type="button"
              className={button + ' inline-flex items-center gap-1.5'}
              onClick={server.open}
            >
              View Gmail drafts <ArrowUpRight size={13} aria-hidden />
            </button>
          </section>
        )}
      </div>
    </section>
  )
}
