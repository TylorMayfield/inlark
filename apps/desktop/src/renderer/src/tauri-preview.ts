import type { DesktopMailAPI, Settings } from '@inlark/core'

type Theme = Settings['theme']

export type PreviewRuntime = {
  info(): Promise<unknown>
  setTheme(theme: Theme): Promise<void>
}

function requiresDesktop(): never {
  throw new Error('Real accounts and native actions are disabled in the inlark Tauri preview.')
}

function theme(value: unknown): value is Theme {
  return value === 'dark' || value === 'light' || value === 'system'
}

function validateRuntime(value: unknown) {
  const response = value as Record<string, unknown> | null
  if (
    !response ||
    response.apiVersion !== 1 ||
    response.mode !== 'tauri-preview' ||
    response.realMail !== false ||
    typeof response.version !== 'string' ||
    (response.theme !== null && !theme(response.theme))
  ) {
    throw new Error('The native preview backend returned an unsupported response.')
  }
  return { theme: response.theme, version: response.version }
}

/** Preview only: no account credentials, provider connections, or external windows. */
export function createTauriPreviewAPI(
  sample: DesktopMailAPI,
  runtime?: PreviewRuntime,
): DesktopMailAPI {
  return {
    ...sample,
    bootstrap: async () => {
      const result = await sample.bootstrap()
      if (!runtime) return result
      const native = validateRuntime(await runtime.info())
      const settings = native.theme
        ? await sample.settings({ ...result.settings, theme: native.theme })
        : result.settings
      return { ...result, settings, version: native.version }
    },
    settings: async (next) => {
      if (runtime) await runtime.setTheme(next.theme)
      return sample.settings(next)
    },
    diagnostics: async () =>
      JSON.stringify(
        {
          mode: 'tauri-preview',
          backend: runtime ? 'rust' : 'browser-fixtures',
          message: 'Mail data is generated locally; real accounts are disabled.',
        },
        null,
        2,
      ),
    discover: async () => requiresDesktop(),
    startMicrosoftSignIn: async () => requiresDesktop(),
    testConnection: async () => requiresDesktop(),
    connect: async () => requiresDesktop(),
    stageAttachments: async () => requiresDesktop(),
    attachment: async () => requiresDesktop(),
    openExternal: async () => requiresDesktop(),
    senderAvatar: async () => null,
  }
}
