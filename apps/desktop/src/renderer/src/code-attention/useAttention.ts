import { useMemo } from 'react'
import { useQaPortfolio } from '../qa/useQaPortfolio'
import { attentionApps, attentionItems } from './attention-model'

export function useAttention(projects: Parameters<typeof attentionApps>[0]) {
  // The directory can be a new array on every render; only reload when its repositories change.
  const identity = JSON.stringify(attentionApps(projects))
  const apps = useMemo(() => JSON.parse(identity) as ReturnType<typeof attentionApps>, [identity])
  const portfolio = useQaPortfolio(apps, false)
  return { ...portfolio, items: attentionItems(portfolio.snapshots) }
}
