export type NotchAlertKind = 'code' | 'reply' | 'payment' | 'mail' | 'call' | 'parcel' | 'rain'

/** Something that needs the user, with the one thing to do about it, if any. */
export interface NotchAlert {
  id: string
  kind: NotchAlertKind
  title: string
  detail: string
  /** When a call starts, which takes the place of the detail. */
  starts?: number
  /** When it stops being worth showing. */
  until: number
  /** Left out when there is nothing to do but know. */
  action?: string
  /** Said on the button for a moment after, such as “Copied”. */
  done?: string
  run?: () => void | Promise<void>
}

/** More would cover the mail; the newest matter most. */
const most = 3

/** Good to know, but never in the way of something to act on. */
export const isGentle = ({ kind }: NotchAlert) => kind === 'parcel' || kind === 'rain'

/** The newest first, and gentle ones last. The same alert again replaces the one before. */
export const withAlert = (alerts: readonly NotchAlert[], alert: NotchAlert) =>
  [alert, ...alerts.filter(({ id }) => id !== alert.id)]
    .sort((a, b) => Number(isGentle(a)) - Number(isGentle(b)))
    .slice(0, most)

export function withoutExpired(alerts: readonly NotchAlert[], now: number) {
  const kept = alerts.filter(({ until }) => until > now)
  return kept.length === alerts.length ? alerts : kept
}

export function startsIn(starts: number, now: number) {
  const minutes = Math.ceil((starts - now) / 60_000)
  if (minutes > 0) return `Starts in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
  return minutes > -1 ? 'Starting now' : 'Already started'
}
