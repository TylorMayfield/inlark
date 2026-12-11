import type { ComponentProps } from 'react'
import { CodeProjects } from './CodeProjects'
import { CodeAttention } from './code-attention/CodeAttention'
import { AppStoreWorkspace } from './appstore/AppStoreWorkspace'
import { RevenueWorkspace } from './revenuecat/RevenueWorkspace'
import './code-landing.css'

export type CodeHomeView = 'attention' | 'overview' | 'revenue' | 'app-store'
/** QA no longer has its own view: a stored 'qa' falls back to Needs attention. */
export const codeHomeView = (value: unknown): value is CodeHomeView =>
  ['attention', 'overview', 'revenue', 'app-store'].includes(value as string)

/** The Code sidebar chooses the view; each view supplies its own single header. */
export function CodeLanding({
  view,
  settings,
  ...props
}: ComponentProps<typeof CodeProjects> & {
  view: CodeHomeView
  settings: () => void
}) {
  if (props.active) return <CodeProjects {...props} />
  return (
    <section className="code-landing" aria-label="Code workspace">
      {view === 'overview' ? (
        <CodeProjects {...props} />
      ) : view === 'app-store' ? (
        <AppStoreWorkspace settings={settings} />
      ) : view === 'revenue' ? (
        <RevenueWorkspace settings={settings} />
      ) : (
        <CodeAttention key={props.accountId} {...props} />
      )}
    </section>
  )
}
