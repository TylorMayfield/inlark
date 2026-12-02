import { parseFeed } from './calendar-feed-parser'
self.onmessage = (message: MessageEvent<string>) => {
  try {
    self.postMessage(parseFeed(message.data))
  } catch {
    self.postMessage(null)
  }
}
