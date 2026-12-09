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

export type AssistantHealth = {
  label: string
  tone: 'ready' | 'problem' | 'neutral'
  help?: string
}

/** What is actually known about the chosen provider; never assumes it works. */
export function assistantHealth(
  provider: AssistantProvider,
  status: AssistantStatus | undefined,
  checking: boolean,
): AssistantHealth {
  if (checking) return { label: 'Checking…', tone: 'neutral' }
  if (!status) return { label: 'Not checked', tone: 'neutral' }
  const claude = provider === 'claude'
  if (!status.installed)
    return {
      label: 'Codex CLI not found',
      tone: 'problem',
      help: 'Install the Codex CLI, then check again.',
    }
  if (status.auth === 'signedIn')
    return {
      label: claude ? 'API key accepted' : 'Signed in',
      tone: 'ready',
      help: claude ? undefined : (status.version ?? undefined),
    }
  if (status.auth === 'signedOut')
    return claude
      ? {
          label: 'API key rejected',
          tone: 'problem',
          help: 'Replace the key with one from the Anthropic Console.',
        }
      : {
          label: 'Not signed in',
          tone: 'problem',
          help: 'Run codex login in your terminal, then check again.',
        }
  if (status.auth === 'noKey')
    return {
      label: 'No API key',
      tone: 'problem',
      help: 'Add an Anthropic API key to use Claude.',
    }
  return {
    label: 'Could not verify',
    tone: 'neutral',
    help: claude
      ? 'Anthropic could not be reached to check your key. Check your connection and try again.'
      : 'The Codex CLI did not report whether you are signed in.',
  }
}
