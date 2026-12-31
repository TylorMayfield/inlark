import { useEffect, useRef } from 'react'

/** Saves what is open. Answers true when nothing would be lost, or says what is in the way. */
type Check = () => true | string | Promise<true | string>

const checks = new Set<Check>()

export function beforeRestart(check: Check) {
  checks.add(check)
  return () => void checks.delete(check)
}

/** For screens that can hold work that isn't saved yet. */
export function useBeforeRestart(check: Check) {
  const latest = useRef(check)
  useEffect(() => {
    latest.current = check
  })
  useEffect(() => beforeRestart(() => latest.current()), [])
}

/**
 * Asks one screen at a time and stops at the first that isn't ready. Everything is asked twice,
 * because a screen can change while a later one is still saving: undoing a send reopens the email.
 */
export async function readyToRestart(): Promise<true | string> {
  for (let round = 0; round < 2; round++)
    for (const check of [...checks]) {
      const answer = await check()
      if (answer !== true) return answer
    }
  return true
}
