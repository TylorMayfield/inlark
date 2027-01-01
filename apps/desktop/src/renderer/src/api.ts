import { isTauri } from '@tauri-apps/api/core'
import { invoke } from './event-log/invoke'
import type { DesktopMailAPI } from '@inlark/core'
import { demoAPI } from './demo'
import { isTauriPreview } from './tauri-build'
import { createTauriPreviewAPI } from './tauri-preview'
export { isTauriPreview } from './tauri-build'
declare global {
  interface Window {
    mail?: DesktopMailAPI
  }
}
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
