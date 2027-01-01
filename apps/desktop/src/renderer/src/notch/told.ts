import { readSavedPreference, writeSavedPreference } from '../saved-preference'

/** What the notch already said, so that opening inlark again doesn’t repeat it. */
type Told = Record<string, number>
const kept = 2 * 24 * 60 * 60_000
const isTold = (value: unknown): value is Told =>
  !!value && typeof value === 'object' && Object.values(value).every(Number.isFinite)
const read = () => readSavedPreference('notch', 'told', isTold) ?? {}

export const lastTold = (key: string): number | undefined => read()[key]

export function tell(key: string, at: number) {
  const recent = Object.entries(read()).filter(([, time]) => time > Date.now() - kept)
  writeSavedPreference('notch', 'told', { ...Object.fromEntries(recent), [key]: at })
}
