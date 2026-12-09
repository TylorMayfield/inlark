import type { ComponentProps } from 'react'
import { CodeProjects } from './CodeProjects'
import { CodeAttention } from './code-attention/CodeAttention'
import { AppStoreWorkspace } from './appstore/AppStoreWorkspace'
import { QaWorkspace } from './qa/QaWorkspace'
import { RevenueWorkspace } from './revenuecat/RevenueWorkspace'
import './code-landing.css'

export type CodeHomeView = 'attention' | 'overview' | 'qa' | 'revenue' | 'app-store'
export const codeHomeView = (value: unknown): value is CodeHomeView =>
  ['attention', 'overview', 'qa', 'revenue', 'app-store'].includes(value as string)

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
      {view === 'attention' ? (
        <CodeAttention key={props.accountId} {...props} />
      ) : view === 'qa' ? (
        <QaWorkspace
          key={props.accountId}
          accountId={props.accountId}
          projects={props.projects}
          loading={props.loading}
          error={props.error}
          retry={props.retry}
          openCode={(location) => props.select(location ?? null)}
        />
      ) : view === 'app-store' ? (
        <AppStoreWorkspace settings={settings} />
      ) : view === 'revenue' ? (
        <RevenueWorkspace settings={settings} />
      ) : (
        <CodeProjects {...props} />
      )}
    </section>
  )
}
