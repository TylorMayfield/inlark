import { QueryClientProvider } from '@tanstack/react-query'
import {
  createRootRoute,
  createRoute,
  createRouter,
  createHashHistory,
  RouterProvider,
} from '@tanstack/react-router'
import { TooltipProvider } from '@inlark/ui'
import { App } from './App'
import { queryClient } from './cache'
import { ShortcutsProvider } from './ShortcutsProvider'

export { restoreCache } from './cache'

export interface RouteSearch {
  view?: string
  account?: string
  folder?: string
  thread?: string
  threadAccount?: string
  q?: string
}
const rootRoute = createRootRoute()
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: (input: Record<string, unknown>): RouteSearch =>
    Object.fromEntries(
      Object.entries(input).filter(
        ([key, value]) =>
          ['view', 'account', 'folder', 'thread', 'threadAccount', 'q'].includes(key) &&
          typeof value === 'string',
      ),
    ),
  component: App,
})
const router = createRouter({
  routeTree: rootRoute.addChildren([indexRoute]),
  history: createHashHistory(),
})
if (!location.hash || location.hash === '#/') {
  try {
    const saved = JSON.parse(localStorage.getItem('last-location') || 'null') as RouteSearch | null
    const search = Object.fromEntries(
      Object.entries(saved || {}).filter(
        ([key, value]) => ['view', 'account', 'folder'].includes(key) && typeof value === 'string',
      ),
    )
    if (Object.keys(search).length) void router.navigate({ to: '/', search, replace: true })
  } catch {
    /* Start in the inbox when there is nothing valid to restore. */
  }
}
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

export function SampleWorkspace() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delay={500}>
        <ShortcutsProvider>
          <RouterProvider router={router} />
        </ShortcutsProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
}
