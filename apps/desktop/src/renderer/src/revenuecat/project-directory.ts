import type { RevenueKeyKind, RevenuePage, RevenueProject } from './contracts'

/** Replace a directory only after every accessible-project page has been confirmed. */
export async function revenueProjectDirectory(
  load: (cursor?: string) => Promise<RevenuePage<RevenueProject>>,
): Promise<RevenuePage<RevenueProject>> {
  const projects = new Map<string, RevenueProject>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  let keyKind: RevenueKeyKind | undefined
  for (let page = 0; page < 100; page++) {
    const result = await load(cursor)
    if (keyKind && result.keyKind && keyKind !== result.keyKind)
      throw new Error('Your RevenueCat connection changed while loading projects. Refresh again.')
    keyKind ??= result.keyKind
    for (const project of result.items) projects.set(project.id, project)
    if (!result.nextCursor)
      return { items: [...projects.values()], nextCursor: null, ...(keyKind ? { keyKind } : {}) }
    if (cursors.has(result.nextCursor))
      throw new Error('RevenueCat returned a repeated project page. Try refreshing again.')
    cursors.add(result.nextCursor)
    cursor = result.nextCursor
  }
  throw new Error(
    'RevenueCat returned too many project pages. Limit this key to a smaller selection of projects.',
  )
}
