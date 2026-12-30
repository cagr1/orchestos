import { useEffect, useState } from 'react'
import { CONFIG_CHANGED } from '../api/settings'

/** Changes when Settings saves the configuration, so mounted views read it again. */
export function useConfigRevision(): number {
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const changed = () => setRevision((value) => value + 1)
    window.addEventListener(CONFIG_CHANGED, changed)
    return () => window.removeEventListener(CONFIG_CHANGED, changed)
  }, [])
  return revision
}
