import {
  Box,
  Check,
  Download,
  ExternalLink,
  GitBranch,
  RefreshCw,
  Terminal,
} from '@inlark/ui/icons'
import { useEffect } from 'react'
import { useLocalTools } from './runtime'

const button =
  'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-raised px-3 py-1.5 text-[12px] font-medium text-secondary hover:bg-hover focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-40'
const definitions = [
  {
    tool: 'git' as const,
    name: 'Git',
    icon: GitBranch,
    description: 'Version control for your project repositories.',
  },
  {
    tool: 'codex' as const,
    name: 'Codex CLI',
    icon: Terminal,
    description: 'Runs repository tasks, and the assistant when Codex is chosen.',
  },
  {
    tool: 'docker' as const,
    name: 'Docker',
    icon: Box,
    description: 'Run and manage containers on your device.',
  },
]

export function LocalToolsSettings({
  compact = false,
  manageDocker,
}: {
  compact?: boolean
  manageDocker?: () => void
}) {
  const controller = useLocalTools()
  const { tools, busy, error, notice, available } = controller
  useEffect(() => {
    if (!tools) void controller.check()
  }, [])

  return (
    <section aria-label="Git, Codex, and Docker" aria-busy={Boolean(busy)} className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[13px] font-medium text-strong">On this device</h3>
          {!compact && (
            <p className="mt-1.5 text-[12px] text-muted">
              Check your tools and keep them ready to use.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={button}
            disabled={Boolean(busy) || !available}
            onClick={() => void controller.check()}
          >
            <RefreshCw
              size={13}
              className={busy === 'status' ? 'animate-spin motion-reduce:animate-none' : ''}
              aria-hidden
            />
            {busy === 'status' ? 'Checking…' : 'Check status'}
          </button>
          <button
            type="button"
            className={button}
            disabled={Boolean(busy) || !available || !tools}
            onClick={() => void controller.check(true)}
          >
            {busy === 'updates' ? 'Checking updates…' : 'Check for updates'}
          </button>
        </div>
      </div>
      {!available && (
        <p className="rounded-lg border border-border-strong bg-surface p-4 text-[12px] leading-relaxed text-muted">
          Open the desktop app to check, install, and update Git, Codex, and Docker.
        </p>
      )}
      <div className="overflow-hidden rounded-lg border border-border-strong bg-surface/40">
        {definitions.map(({ tool, name, icon: Icon, description }) => {
          const status = tools?.find((item) => item.tool === tool)
          const working = busy === tool
          const external = status?.actionLabel.startsWith('Open')
          const isCurrent =
            tool !== 'docker' && status?.updateAvailable === false && !status.updateError
          const health = status?.error
            ? 'Needs attention'
            : status?.installed
              ? status.updateAvailable
                ? tool === 'docker'
                  ? 'New CLI release'
                  : 'Update available'
                : 'Installed'
              : status
                ? 'Not installed'
                : available
                  ? busy
                    ? 'Checking…'
                    : 'Not checked'
                  : 'Desktop only'
          return (
            <article
              key={tool}
              aria-label={name}
              className="border-t border-border p-4 first:border-t-0"
            >
              <div className="flex items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border-strong bg-raised text-secondary">
                  <Icon size={18} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h4 className="text-[13px] font-semibold text-strong">{name}</h4>
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] ${status?.error ? 'text-danger' : status?.updateAvailable ? 'text-accent' : 'text-muted'}`}
                    >
                      {status?.installed && !status.error && <Check size={11} aria-hidden />}
                      {health}
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed text-muted">{description}</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-0 text-[11px] text-muted">
                  <p className="text-[12px] text-secondary">
                    {status?.version ? (
                      <>
                        <span className="font-mono">{status.version}</span>
                        <span className="mx-2 text-faint">·</span>
                        {status.manager}
                      </>
                    ) : status ? (
                      status.error ? (
                        'Installation needs attention'
                      ) : (
                        'Ready to install'
                      )
                    ) : available ? (
                      'Looking for an installation'
                    ) : (
                      'Available in the desktop app'
                    )}
                  </p>
                  {status?.latestVersion && (
                    <p className="mt-1.5">
                      {isCurrent
                        ? 'Up to date'
                        : `Latest ${tool === 'docker' ? 'CLI ' : ''}release: ${status.latestVersion}`}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  className={button}
                  disabled={
                    Boolean(busy) ||
                    !available ||
                    !status ||
                    Boolean(status.error) ||
                    (isCurrent && !external)
                  }
                  onClick={() => void controller.manage(tool)}
                  aria-label={`${status?.actionLabel || 'Install'} ${name}`}
                >
                  {working ? (
                    <RefreshCw
                      size={13}
                      className="animate-spin motion-reduce:animate-none"
                      aria-hidden
                    />
                  ) : external ? (
                    <ExternalLink size={13} aria-hidden />
                  ) : (
                    <Download size={13} aria-hidden />
                  )}
                  {working
                    ? status?.installed
                      ? 'Updating…'
                      : 'Installing…'
                    : isCurrent && !external
                      ? 'Up to date'
                      : status?.actionLabel || 'Install'}
                </button>
              </div>
              {tool === 'docker' && manageDocker && (
                <button
                  type="button"
                  onClick={manageDocker}
                  className="mt-3 rounded text-[12px] text-accent hover:underline focus-visible:outline-2"
                >
                  Manage containers →
                </button>
              )}
              {status && (
                <>
                  {(external || status.manager === 'System package manager') && (
                    <p className="mt-3 text-[11px] leading-relaxed text-muted">
                      {status.actionHint}
                    </p>
                  )}
                  {(status.error || status.updateError) && (
                    <p role="status" className="mt-2 text-[11px] leading-relaxed text-danger">
                      {status.error || status.updateError}
                    </p>
                  )}
                  <div className="mt-3 flex justify-end">
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      className="inline-flex items-center gap-1 rounded text-[11px] text-muted hover:text-foreground focus-visible:outline-2 disabled:opacity-40"
                      onClick={() => void controller.guide(tool)}
                    >
                      Install guide <ExternalLink size={11} aria-hidden />
                    </button>
                  </div>
                </>
              )}
            </article>
          )
        })}
      </div>
      <div aria-live="polite" aria-atomic="true" className="min-h-5 text-[12px] leading-relaxed">
        {error ? (
          <p role="alert" className="text-danger">
            {error}
          </p>
        ) : busy ? (
          <p className="text-muted">
            {busy === 'git' || busy === 'codex' || busy === 'docker'
              ? `${busy === 'git' ? 'Git' : busy === 'docker' ? 'Docker' : 'Codex'} is being prepared. You can keep using inlark.`
              : 'Checking your local tools…'}
          </p>
        ) : notice ? (
          <p className="text-secondary">{notice}</p>
        ) : null}
      </div>
    </section>
  )
}
