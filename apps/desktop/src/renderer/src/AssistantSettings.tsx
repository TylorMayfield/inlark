import { Check, ShieldCheck, Sparkles } from '@inlark/ui/icons'
import { useEffect, useId } from 'react'
import { ClaudeKeyForm } from './ClaudeKeyForm'
import { LocalToolsSettings } from './local-tools/LocalToolsSettings'
import { assistantHealth, type AssistantState } from './assistant-status'
import './codex-settings.css'

const button =
  'rounded-md border border-border-strong bg-raised px-3 py-2 text-xs font-medium hover:bg-hover focus-visible:outline-2 disabled:opacity-40'
const providers = [
  { value: 'codex', name: 'Codex', detail: 'Local Codex CLI and your own sign-in' },
  { value: 'claude', name: 'Claude', detail: 'Anthropic API with your own key' },
] as const

/** The one provider choice, shown in Settings → Integrations and beside the command bar. */
export function AssistantSettings({
  assistant,
  openTools,
}: {
  assistant: AssistantState
  /** Without it, the Codex installer is shown in place. */
  openTools?: () => void
}) {
  const { provider, name, enabled, status, checking, blocked, error } = assistant
  const id = useId()
  useEffect(() => {
    void assistant.check()
  }, [])
  const health = assistantHealth(provider, status, checking)
  const missing = provider === 'codex' && status?.installed === false

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="rounded-lg border border-border-strong bg-surface/40"
    >
      <div className="flex items-start gap-3 p-5 pb-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border-strong bg-raised text-secondary">
          <Sparkles size={18} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-title`} className="text-[13px] font-semibold text-strong">
            Assistant
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Answers questions, drafts replies, plans tasks, and writes commit messages.
          </p>
        </div>
        <button
          id={`${id}-enable`}
          className="codex-switch mt-1"
          type="button"
          role="switch"
          aria-checked={enabled ?? false}
          aria-describedby={`${id}-help`}
          disabled={blocked || enabled === undefined}
          onClick={() => void assistant.setEnabled(!enabled)}
        >
          <span aria-hidden />
          <span className="sr-only">Enable assistant</span>
        </button>
      </div>

      <div className="grid gap-4 border-t border-border p-5">
        <fieldset disabled={blocked || enabled === undefined}>
          <legend className="mb-2 text-xs text-muted">Provider</legend>
          <div className="flex flex-wrap gap-2">
            {providers.map((option) => (
              <label
                key={option.value}
                className="min-w-52 flex-1 cursor-pointer rounded-md border border-border-strong px-3 py-2.5 text-xs text-muted hover:bg-hover has-checked:border-accent has-checked:bg-raised has-focus-visible:outline-2"
              >
                <input
                  type="radio"
                  name={`${id}-provider`}
                  className="sr-only"
                  checked={provider === option.value}
                  onChange={() => void assistant.setProvider(option.value)}
                />
                <span className="flex items-center justify-between gap-2 font-medium text-strong">
                  {option.name}
                  {provider === option.value && (
                    <Check size={13} className="text-accent" aria-hidden />
                  )}
                </span>
                <span className="mt-1 block text-[11px]">{option.detail}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="flex items-center gap-2 text-xs">
              <span
                aria-hidden
                className={`size-1.5 rounded-full ${health.tone === 'ready' ? 'bg-success' : health.tone === 'problem' ? 'bg-danger' : 'bg-faint'}`}
              />
              <span className="text-strong">{health.label}</span>
            </p>
            <button
              type="button"
              className={button}
              disabled={blocked}
              onClick={() => void assistant.check()}
            >
              Check again
            </button>
          </div>
          {health.help && (
            <p className="mt-1.5 text-xs leading-relaxed text-muted">{health.help}</p>
          )}
          {missing && openTools && (
            <button
              type="button"
              className="mt-2 rounded text-xs text-accent hover:underline focus-visible:outline-2"
              onClick={openTools}
            >
              Open Developer tools →
            </button>
          )}
          {provider === 'claude' && (
            <ClaudeKeyForm
              saved={status !== undefined && status.auth !== 'noKey'}
              disabled={blocked}
              onChange={assistant.setKey}
            />
          )}
          {error && (
            <p className="mt-2 text-xs text-danger" role="alert">
              {error}
            </p>
          )}
        </div>

        {provider === 'codex' && !openTools && <LocalToolsSettings compact />}

        <p id={`${id}-help`} className="text-xs leading-relaxed text-muted">
          The switch turns on Ask {name} (Ctrl/⌘ + J) and repository tasks.{' '}
          {provider === 'claude'
            ? 'Tasks that work in a repository, including QA setup, run in Claude Code on this computer, using its own sign-in. Install it and run claude once to sign in.'
            : 'Tasks that work in a repository, including QA setup, run in the Codex CLI.'}
        </p>
        <p className="codex-privacy">
          <ShieldCheck size={15} strokeWidth={1.7} aria-hidden />
          <span>
            Relevant email text is shared with {provider === 'claude' ? 'Anthropic' : 'Codex'} only
            when mail context is on. Attachments stay out, and {name} cannot change or send mail.
            Task questions include RevenueCat metrics only when you switch that on for the task.
          </span>
        </p>
      </div>
    </section>
  )
}
