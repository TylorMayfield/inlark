import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { PlanningDialog } from './PlanningDialog'
import { CodexPlanningBridge } from './bridge'
import type { PlanningRequest } from './model'

const PlannerContext = createContext<{ open: (request?: PlanningRequest) => void } | null>(null)
export function WorkspacePlannerProvider({
  children,
  viewCalendar,
}: {
  children: ReactNode
  viewCalendar: (date: string) => void
}) {
  const bridge = useContext(CodexPlanningBridge)
  const [request, setRequest] = useState<(PlanningRequest & { sequence: number }) | null>(null)
  const open = useCallback(
    (request: PlanningRequest = {}) => setRequest({ ...request, sequence: Date.now() }),
    [],
  )
  useEffect(() => bridge?.register((prompt) => open({ prompt })), [bridge?.register, open])
  return (
    <PlannerContext.Provider value={{ open }}>
      {children}
      {request && (
        <PlanningDialog
          key={request.sequence}
          request={request}
          close={() => setRequest(null)}
          viewCalendar={viewCalendar}
        />
      )}
    </PlannerContext.Provider>
  )
}
export function useWorkspacePlanner() {
  return useContext(PlannerContext)
}
