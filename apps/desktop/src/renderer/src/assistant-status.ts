export type AssistantProvider = 'codex' | 'claude'
export type AssistantName = 'Codex' | 'Claude'

export type AssistantStatus = {
  installed: boolean
  version: string | null
  auth: 'signedIn' | 'signedOut' | 'unknown' | 'unchecked' | 'noKey'
}

export type AssistantState = {
  provider: AssistantProvider
  name: AssistantName
  enabled: boolean | undefined
  status: AssistantStatus | undefined
  checking: boolean
  blocked: boolean
  error: string
  check: () => Promise<void>
  setEnabled: (enabled: boolean) => Promise<void>
  setProvider: (provider: AssistantProvider) => Promise<boolean>
  setKey: (key: string | null) => Promise<boolean>
}

export type Tone = 'ready' | 'problem' | 'neutral'

export type SetupItem = {
  id: 'codex' | 'sign-in' | 'key'
  label: string
  /** What this piece is needed for. */
  purpose: string
  value: string
  tone: Tone
  help?: string
}

const versionOnly = (version: string | null | undefined) =>
  version?.replace(/^codex-cli\s+/, '') ?? null

/** One row per thing the chosen provider needs; never claims more than was checked. */
export function assistantSetup(
  provider: AssistantProvider,
  status: AssistantStatus | undefined,
): SetupItem[] {
  const unchecked = { value: 'Not checked', tone: 'neutral' as const }
  if (provider === 'codex') {
    const cli: SetupItem = {
      id: 'codex',
      label: 'Codex CLI',
      purpose: 'Runs every assistant feature on this computer',
      ...(!status
        ? unchecked
        : status.installed
          ? { value: versionOnly(status.version) ?? 'Installed', tone: 'ready' as const }
          : {
              value: 'Not found',
              tone: 'problem' as const,
              help: 'Install the Codex CLI from Developer tools, then check again.',
            }),
    }
    const signIn: SetupItem = {
      id: 'sign-in',
      label: 'Sign-in',
      purpose: 'Your ChatGPT or OpenAI account',
      ...(!status
        ? unchecked
        : !status.installed
          ? { value: 'Needs the CLI', tone: 'neutral' as const }
          : status.auth === 'signedIn'
            ? { value: 'Signed in', tone: 'ready' as const }
            : status.auth === 'signedOut'
              ? {
                  value: 'Not signed in',
                  tone: 'problem' as const,
                  help: 'Run codex login in a terminal, then check again.',
                }
              : {
                  value: 'Couldn’t verify',
                  tone: 'neutral' as const,
                  help: 'The Codex CLI didn’t report whether you’re signed in.',
                }),
    }
    return [cli, signIn]
  }
  const key: SetupItem = {
    id: 'key',
    label: 'API key',
    purpose: 'Ask Claude, reply drafts, and planning',
    ...(!status
      ? unchecked
      : status.auth === 'signedIn'
        ? { value: 'Accepted', tone: 'ready' as const }
        : status.auth === 'signedOut'
          ? {
              value: 'Rejected',
              tone: 'problem' as const,
              help: 'Replace it with an active key from the Anthropic Console.',
            }
          : status.auth === 'noKey'
            ? { value: 'Not added', tone: 'problem' as const }
            : {
                value: 'Saved, not verified',
                tone: 'neutral' as const,
                help: 'Anthropic couldn’t be reached. Check your connection, then check again.',
              }),
  }
  return [key]
}

/** The card's one-word summary. */
export function assistantSummary(
  enabled: boolean | undefined,
  items: SetupItem[],
  checking: boolean,
): { label: string; tone: Tone } {
  if (checking) return { label: 'Checking…', tone: 'neutral' }
  if (enabled === false) return { label: 'Off', tone: 'neutral' }
  if (items.some((item) => item.tone === 'problem'))
    return { label: 'Needs setup', tone: 'problem' }
  if (items.every((item) => item.tone === 'ready')) return { label: 'Ready', tone: 'ready' }
  return { label: 'Not verified', tone: 'neutral' }
}
