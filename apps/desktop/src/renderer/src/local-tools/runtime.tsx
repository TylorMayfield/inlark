import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import type { LocalTool, LocalToolServices, LocalToolStatus } from './contracts'

function toolError(cause: unknown) {
  return typeof cause === 'string' && cause.length < 400
    ? cause
    : 'Couldn’t finish checking your tools. Try again.'
}

function useToolController(services: LocalToolServices) {
  const [tools, setTools] = useState<LocalToolStatus[]>()
  const [busy, setBusy] = useState<LocalTool | 'status' | 'updates' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const lock = useRef(false)

  async function check(updates = false) {
    if (lock.current || !services.available) return
    lock.current = true
    setBusy(updates ? 'updates' : 'status')
    setError('')
    setNotice('')
    try {
      setTools(await services.check(updates))
    } catch (cause) {
      setError(toolError(cause))
    } finally {
      lock.current = false
      setBusy(null)
    }
  }

  async function manage(tool: LocalTool) {
    if (lock.current || !services.available) return
    lock.current = true
    setBusy(tool)
    setError('')
    setNotice('')
    try {
      const result = await services.manage(tool)
      setTools((current) => current?.map((item) => (item.tool === tool ? result.status : item)))
      setNotice(result.message)
    } catch (cause) {
      setError(toolError(cause))
      // An interrupted installer may still have changed the executable.
      try {
        setTools(await services.check(false))
      } catch {
        /* Keep the last known state. */
      }
    } finally {
      lock.current = false
      setBusy(null)
    }
  }

  async function guide(tool: LocalTool) {
    try {
      await services.guide(tool)
    } catch {
      setError('Couldn’t open the install guide. Try again.')
    }
  }

  return { available: services.available, tools, busy, error, notice, check, manage, guide }
}

const LocalToolsContext = createContext<ReturnType<typeof useToolController> | null>(null)

export function LocalToolsProvider({
  services,
  children,
}: {
  services: LocalToolServices
  children: ReactNode
}) {
  const controller = useToolController(services)
  return <LocalToolsContext.Provider value={controller}>{children}</LocalToolsContext.Provider>
}

export function useLocalTools() {
  const value = useContext(LocalToolsContext)
  if (!value) throw new Error('Local tool settings require LocalToolsProvider.')
  return value
}
