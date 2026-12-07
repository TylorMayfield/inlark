import { createContext } from 'react'
export const CodexPlanningBridge = createContext<{
  register: (open: (prompt: string) => void) => () => void
} | null>(null)
