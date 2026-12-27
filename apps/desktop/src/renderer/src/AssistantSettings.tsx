import { Notice } from '@inlark/ui'
import { RefreshCw, ShieldCheck, Sparkles } from '@inlark/ui/icons'
import { useEffect, useId, useState } from 'react'
import { ClaudeKeyForm } from './ClaudeKeyForm'
import { SegmentedControl } from './SegmentedControl'
import {
  assistantSetup,
  assistantSummary,
  type AssistantProvider,
  type AssistantState,
  type SetupItem,
  type Tone,
} from './assistant-status'
import './codex-settings.css'

const action =
  'inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-md border border-border-strong bg-raised px-2.5 text-[11px] font-medium text-secondary hover:bg-hover hover:text-strong focus-visible:outline-2 disabled:opacity-40'
const dot = (tone: Tone) =>
  tone === 'ready' ? 'bg-success' : tone === 'problem' ? 'bg-danger' : 'bg-faint'
const providers = [
  { value: 'codex', label: 'Codex' },
  { value: 'claude', label: 'Claude' },
] as const satisfies readonly { value: AssistantProvider; label: string }[]

/** The one provider choice, shown in Settings → Integrations and beside the command bar. */
export function AssistantSettings({
  assistant,
  openTools,
}: {
  assistant: AssistantState
  /** Opens Developer tools when the Codex CLI is missing. */
  openTools?: () => void
}) {
  const { provider, name, enabled, status, checking, blocked, error } = assistant
  const id = useId()
  const [editingKey, setEditingKey] = useState(false)
  useEffect(() => {
    void assistant.check()
  }, [])
  useEffect(() => setEditingKey(false), [provider])
  const items = assistantSetup(provider, status)
  const summary = assistantSummary(enabled, items, checking)
  const keySaved = status !== undefined && status.auth !== 'noKey'

  function itemAction(item: SetupItem) {
    if (item.id === 'codex' && item.tone === 'problem' && openTools)
      return (
        <button type="button" className={action} onClick={openTools}>
          Developer tools
        </button>
      )
    if (item.id === 'key' && !editingKey)
      return (
        <button
          type="button"
          className={action}
          disabled={blocked || !status}
          onClick={() => setEditingKey(true)}
        >
          {keySaved ? 'Replace key' : 'Add key'}
        </button>
      )
    return null
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      aria-busy={checking}
      className="overflow-hidden rounded-lg border border-border-strong bg-surface/40"
    >
      <header className="flex items-start gap-3 px-5 pt-5 pb-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border-strong bg-raised text-secondary">
          <Sparkles size={18} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-title`} className="text-[13px] font-semibold text-strong">
            Assistant
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Answers questions about your mail, drafts replies, and plans calendar events.
          </p>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${summary.tone === 'ready' ? 'bg-success/10 text-success' : summary.tone === 'problem' ? 'bg-danger/10 text-danger' : 'bg-raised text-muted'}`}
        >
          <span aria-hidden className={`size-1.5 rounded-full ${dot(summary.tone)}`} />
          {summary.label}
        </span>
      </header>

      <div className="divide-y divide-border border-t border-border px-5">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3.5">
          <div className="min-w-0 flex-1">
            <p id={`${id}-provider`} className="text-xs font-medium text-strong">
              Provider
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
              {provider === 'claude'
                ? 'Anthropic’s API, using your own key.'
                : 'The Codex CLI on this computer, signed in with your OpenAI account.'}
            </p>
          </div>
          <SegmentedControl
            label="Assistant provider"
            value={provider}
            options={providers}
            disabled={blocked || enabled === undefined}
            onChange={(value) => void assistant.setProvider(value)}
          />
        </div>
        <div className="flex items-center justify-between gap-6 py-3.5">
          <div className="min-w-0 flex-1">
            <label htmlFor={`${id}-enable`} className="text-xs font-medium text-strong">
              Turn on {name}
            </label>
            <p id={`${id}-enable-help`} className="mt-0.5 text-[11px] leading-relaxed text-muted">
              Adds Ask {name} to the sidebar (Ctrl/⌘ + J) and to Calendar.
            </p>
          </div>
          <button
            id={`${id}-enable`}
            className="codex-switch"
            type="button"
            role="switch"
            aria-checked={enabled ?? false}
            aria-describedby={`${id}-enable-help`}
            disabled={blocked || enabled === undefined}
            onClick={() => void assistant.setEnabled(!enabled)}
          >
            <span aria-hidden />
          </button>
        </div>
      </div>

      <div className="border-t border-border px-5 pt-3.5 pb-4">
        <div className="flex items-center justify-between gap-3">
          <h4 className="text-[11px] font-medium text-muted">Setup</h4>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded px-1 py-0.5 text-[11px] text-muted hover:text-strong focus-visible:outline-2 disabled:opacity-40"
            disabled={blocked}
            onClick={() => void assistant.check()}
          >
            <RefreshCw
              size={11}
              className={checking ? 'animate-spin motion-reduce:animate-none' : ''}
              aria-hidden
            />
            {checking ? 'Checking…' : 'Check again'}
          </button>
        </div>
        <ul className="mt-2 grid gap-1.5" aria-live="polite">
          {items.map((item) => (
            <li key={item.id} className="rounded-md border border-border bg-surface/60 px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${dot(item.tone)}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-strong">{item.label}</p>
                  <p className="text-[11px] text-muted">{item.purpose}</p>
                </div>
                <span
                  className={`text-[11px] ${item.tone === 'problem' ? 'text-danger' : item.tone === 'ready' ? `text-secondary ${item.id === 'codex' ? 'font-mono' : ''}` : 'text-muted'}`}
                >
                  {checking && !status ? 'Checking…' : item.value}
                </span>
                {itemAction(item)}
              </div>
              {item.help && (
                <p className="mt-1.5 pl-4.5 text-[11px] leading-relaxed text-muted">{item.help}</p>
              )}
              {item.id === 'key' && editingKey && (
                <ClaudeKeyForm
                  saved={keySaved}
                  disabled={blocked}
                  onChange={assistant.setKey}
                  close={() => setEditingKey(false)}
                />
              )}
            </li>
          ))}
        </ul>
        {error && <Notice className="mt-2">{error}</Notice>}
      </div>

      <p className="flex items-start gap-2 border-t border-border bg-surface/60 px-5 py-3 text-[11px] leading-relaxed text-muted">
        <ShieldCheck size={13} className="mt-px shrink-0" aria-hidden />
        <span>
          Email text goes to {provider === 'claude' ? 'Anthropic' : 'OpenAI'} only when you include
          it, and attachments never do. {name} can’t send or change mail.
        </span>
      </p>
    </section>
  )
}
