import { useEffect, useState } from 'react'
import type { Contact } from './contacts'

/** Read each time, so people added a moment ago are there. */
export function useContacts(load: () => Promise<Contact[]>) {
  const [state, setState] = useState<{ found?: Contact[]; failed?: boolean }>({})
  useEffect(() => {
    let active = true
    load().then(
      (found) => active && setState({ found }),
      () => active && setState({ failed: true }),
    )
    return () => {
      active = false
    }
  }, [load])
  return state
}
