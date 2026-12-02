import { invoke, isTauri } from '@tauri-apps/api/core'
import type { DesktopMailAPI } from '@inlark/core'
import { demoAPI } from './demo'
import { createTauriPreviewAPI } from './tauri-preview'
declare global {
  interface Window {
    mail?: DesktopMailAPI
  }
}
export const isTauriPreview =
  typeof __INLARK_TAURI_PREVIEW__ !== 'undefined' && __INLARK_TAURI_PREVIEW__
export const isDemo =
  isTauriPreview ||
  new URLSearchParams(location.search).has('demo') ||
  (!window.mail && location.protocol !== 'inlark:')
const unavailable = new Proxy({} as DesktopMailAPI, {
  get: (_target, method) =>
    method === 'onEvent'
      ? () => () => {}
      : async () => {
          throw new Error(
            'The desktop connection could not start. Restart inlark or reinstall the application.',
          )
        },
})
export const api: DesktopMailAPI = isTauriPreview
  ? createTauriPreviewAPI(
      demoAPI,
      isTauri()
        ? {
            info: () => invoke('preview_runtime_info'),
            setTheme: (theme) => invoke('preview_set_theme', { theme }),
          }
        : undefined,
    )
  : isDemo
    ? demoAPI
    : window.mail || unavailable
