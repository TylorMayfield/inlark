import { ArrowUpRight, FileText, SquarePen, X } from '@inlark/ui/icons'
import { gmailDraftSummary } from './gmail-draft-summary'
import type { GmailDraft } from './jmap-native'
import { ContextMenuTarget, Notice } from '@inlark/ui'
import { copyContextText } from './ContextMenus'
import { LoadingState } from './LoadingStates'
import { ScreenHeader } from './ScreenHeader'
import { AccountBadge } from './native-mail/accounts/AccountBadge'

const button =
  'rounded-md border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium hover:bg-hover focus-visible:outline-2 disabled:opacity-40'
const muted = 'text-xs text-muted'

export function GmailDraftsPanel({
  support,
  failed,
  drafts,
  canCompose,
  server,
  reopen,
  retry,
  close,
}: {
  support?: boolean
  failed: boolean
  /** Every draft on this device, from every account. Missing until they have been read. */
  drafts?: { accountId: string; id: string; draft: GmailDraft }[]
  canCompose: boolean
  server?: { open: () => void }
  /** Without a draft, starts a new message. */
  reopen: (saved?: { accountId: string; id: string }) => void
  retry: () => void
  close: () => void
}) {
  return (
    <section aria-label="Drafts" className="min-h-0 min-w-0 overflow-auto">
      <ScreenHeader title="Drafts" subtitle="Pick up where you left off.">
        <button
          type="button"
          aria-label="Close Drafts"
          onClick={close}
          className="rounded-md p-1.5 text-muted hover:bg-hover focus-visible:outline-2"
        >
          <X size={16} aria-hidden />
        </button>
      </ScreenHeader>
      <div className="grid max-w-3xl gap-5 p-5">
        <section aria-label="Drafts on this device" className="grid gap-2">
          <h3 className="text-xs font-semibold text-muted">On this device</h3>
          {failed && drafts !== undefined && (
            <Notice action={{ label: 'Try again', run: retry }}>
              {'Could not refresh your saved drafts. Showing the last saved version.'}
            </Notice>
          )}
          {failed && drafts === undefined ? (
            <Notice action={{ label: 'Try again', run: retry }}>
              {'Could not read your saved drafts. Nothing has been cleared.'}
            </Notice>
          ) : support === false ? (
            <p className={muted}>Local draft recovery is available on macOS and Linux.</p>
          ) : drafts === undefined ? (
            <LoadingState
              label="Checking for saved drafts"
              className="rounded-md border border-border-strong p-4"
            >
              <div className="grid gap-3">
                <i className="loading-line w-1/3" />
                <i className="loading-line w-2/3" />
              </div>
            </LoadingState>
          ) : drafts.length ? (
            drafts.map(({ accountId, id, draft }) => {
              const summary = gmailDraftSummary(draft)
              return (
                <ContextMenuTarget
                  key={accountId + id}
                  label="Draft actions"
                  items={[
                    {
                      label: summary.action,
                      icon: <SquarePen size={14} />,
                      disabled: !canCompose,
                      onSelect: () => reopen({ accountId, id }),
                    },
                    {
                      label: 'Copy subject',
                      onSelect: () => copyContextText(draft.subject || '(No subject)'),
                    },
                  ]}
                >
                  <button
                    className="flex w-full min-w-0 items-center gap-3 rounded-md border border-border-strong bg-surface p-3 text-left hover:bg-hover focus-visible:outline-2 disabled:opacity-40"
                    onClick={() => reopen({ accountId, id })}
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
                    <AccountBadge accountId={accountId} size="large" />
                    <span className="shrink-0 text-xs font-medium text-primary">
                      {summary.action}
                    </span>
                  </button>
                </ContextMenuTarget>
              )
            })
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border-strong p-3">
              <p className={muted}>No drafts saved on this device.</p>
              <button
                type="button"
                className={button + ' inline-flex items-center gap-1.5'}
                disabled={!canCompose}
                onClick={() => reopen()}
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
