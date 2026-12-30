import { maxLocation, maxNotes, type CalendarEvent } from './calendar'
import { mailLink, mailTextParts } from './mail-links'

export type Call = { url: string; provider: string }

export const maxCallLength = 2048
/** Long enough for any real invitation, short enough to search quickly. */
const maxText = 20_000

const under = (host: string, ...domains: string[]) =>
  domains.some((domain) => host === domain || host.endsWith('.' + domain))

/** The page that starts a call, not the dial-in numbers, options and help that sit beside it. */
const providers: { name: string; matches: (host: string, path: string) => boolean }[] = [
  {
    name: 'Google Meet',
    matches: (host, path) =>
      host === 'meet.google.com' &&
      /^\/(?:[a-z]{3}-[a-z]{4}-[a-z]{3}|lookup\/[^/]+)\/?$/i.test(path),
  },
  {
    name: 'Zoom',
    matches: (host, path) =>
      under(host, 'zoom.us', 'zoom.com', 'zoomgov.com') &&
      /^\/(?:j|my|w|s|wc\/join)\/[^/]+/.test(path),
  },
  {
    name: 'Microsoft Teams',
    matches: (host, path) =>
      under(host, 'teams.microsoft.com', 'teams.live.com', 'teams.microsoft.us') &&
      /^\/(?:l\/meetup-join|meet)\/[^/]+/.test(path),
  },
  {
    name: 'Webex',
    matches: (host, path) =>
      under(host, 'webex.com') && /\/(?:meet|join)\/[^/]+|\/j\.php$|\/joinservice\//.test(path),
  },
  {
    name: 'GoTo Meeting',
    matches: (host, path) =>
      (under(host, 'gotomeeting.com') && /^\/join\/[^/]+/.test(path)) ||
      (['meet.goto.com', 'gotomeet.me'].includes(host) && path.length > 1),
  },
  {
    name: 'FaceTime',
    matches: (host, path) => host === 'facetime.apple.com' && path.startsWith('/join'),
  },
  { name: 'Jitsi Meet', matches: (host, path) => host === 'meet.jit.si' && path.length > 1 },
]

/** Outlook and Google wrap links in a redirect of their own. */
function unwrapped(url: URL): URL {
  const inner = under(url.hostname, 'safelinks.protection.outlook.com')
    ? url.searchParams.get('url')
    : url.hostname === 'www.google.com' && url.pathname === '/url'
      ? url.searchParams.get('q')
      : null
  const link = inner ? mailLink(inner) : null
  return link ? new URL(link) : url
}

/** `named` means the event itself calls this its conference, so an unknown service is fine. */
export function callFrom(value: string, named = false): Call | undefined {
  const link = mailLink(value)
  if (!link) return undefined
  const url = unwrapped(new URL(link))
  if (url.protocol !== 'https:' || url.href.length > maxCallLength) return undefined
  const provider = providers.find(({ matches }) => matches(url.hostname, url.pathname))
  if (provider) return { url: url.href, provider: provider.name }
  return named ? { url: url.href, provider: '' } : undefined
}

export function findCall(text: string): Call | undefined {
  // Some calendars write descriptions as HTML.
  for (const part of mailTextParts(text.slice(0, maxText).replaceAll('&amp;', '&'))) {
    const call = part.url && callFrom(part.url)
    if (call) return call
  }
  return undefined
}

/** Text saved at its size limit was probably cut, so its last word may be half a link. */
const whole = (text: string, limit: number) =>
  text.length < limit ? text : text.replace(/\S+$/, '')

/** What the person can see and edit comes first, except that notes often mention other calls. */
export function eventCall(
  event: Pick<CalendarEvent, 'location' | 'notes' | 'call'>,
): Call | undefined {
  return (
    findCall(whole(event.location, maxLocation)) ??
    (event.call ? callFrom(event.call, true) : undefined) ??
    findCall(whole(event.notes, maxNotes))
  )
}

/** The name of the service when a location is nothing but its link. */
export function locationLabel(location: string): string {
  return (/^\S+$/.test(location) && callFrom(location)?.provider) || location
}

const soon = 10 * 60_000

/** From ten minutes before the start until the end. */
export function callIsOn(event: CalendarEvent, now: Date): boolean {
  if (event.allDay) return false
  const start = new Date(`${event.date}T${event.start}`).getTime()
  const end = new Date(`${event.endDate}T${event.end}`).getTime()
  return now.getTime() >= start - soon && now.getTime() < end
}
