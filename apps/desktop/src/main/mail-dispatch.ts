import { ipcSchemas } from '@inlark/core'

export type MailMethod = keyof typeof ipcSchemas

// Keep the platform transport outside argument validation. The Electron main process still
// authenticates the calling frame before entering here; any future native transport must do the same.
export type MailHandlers = Record<MailMethod, (...args: any[]) => unknown>

export function dispatchMail(handlers: MailHandlers, method: string, args: unknown): unknown {
  if (!Object.hasOwn(ipcSchemas, method)) throw new Error('Unsupported desktop mail operation.')
  const key = method as MailMethod
  const parsed = ipcSchemas[key].safeParse(args)
  if (!parsed.success) throw new Error('Invalid input. Check the fields and try again.')
  return handlers[key](...parsed.data)
}
