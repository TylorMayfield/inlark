import { copyContextText } from '../../ContextMenus'
import type { NotchAlert } from '../../notch/model'
import { codeAge, type MailAlert } from './alerts'

const hour = 60 * 60_000

export const mailNotchId = (id: string) => `mail:${id}`

/** A mail alert as the notch shows it: a code to copy, or an email to open. */
export function mailNotchAlert(
  { id, kind, title, text, account, code }: MailAlert,
  open: (id: string) => void,
  now = Date.now(),
): NotchAlert {
  const detail = [text, account].filter(Boolean).join(' · ')
  const base = { id: mailNotchId(id), title, detail }
  return kind === 'code' && code
    ? {
        ...base,
        kind,
        until: now + codeAge,
        action: 'Copy',
        done: 'Copied',
        run: () => copyContextText(code),
      }
    : {
        ...base,
        kind: kind === 'reply' || kind === 'payment' ? kind : 'mail',
        until: now + hour,
        action: 'Open',
        run: () => open(id),
      }
}
