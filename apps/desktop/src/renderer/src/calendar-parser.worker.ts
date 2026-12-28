import { parseFeed } from './calendar-feed-parser'
import { parseInvites } from './calendar-invite-parser'
import type { CalendarParserRequest } from './calendar-parser'

self.onmessage = ({ data }: MessageEvent<CalendarParserRequest>) => {
  try {
    self.postMessage(
      data.kind === 'feed'
        ? parseFeed(data.text)
        : parseInvites(data.text, undefined, data.account),
    )
  } catch {
    self.postMessage(null)
  }
}
