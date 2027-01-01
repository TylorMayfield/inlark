import type { ContextMenuEntry } from '@inlark/ui'

type LinkAction = (url: string) => ContextMenuEntry
let action: LinkAction | undefined

/**
 * Adds something to do with any web link, in emails and notes alike. The menus are outside of
 * every feature, so the feature registers here. Returns how to take it away again.
 */
export function offerForLinks(next: LinkAction) {
  action = next
  return () => {
    if (action === next) action = undefined
  }
}
export const linkActions = (url: string): ContextMenuEntry[] => (action ? [action(url)] : [])
