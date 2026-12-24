import { useEffect, useState } from 'react'
import type { BrowserPick } from './design-feedback'

export function BrowserSelectionPreview({ pick, domain }: { pick: BrowserPick; domain?: string }) {
  const [shot, setShot] = useState<string>()
  useEffect(() => {
    let current = true
    setShot(undefined)
    void pick.capture.then((dataUrl) => {
      if (current) setShot(dataUrl)
    })
    return () => {
      current = false
    }
  }, [pick.capture])
  return (
    <>
      {shot && <img src={shot} alt="" className="h-8 max-w-16 rounded-control object-contain" />}
      <span className="min-w-0 truncate">{`<${pick.element.tag}> ${pick.element.text}`}</span>
      {domain && <span className="shrink-0 text-app-muted">{domain}</span>}
    </>
  )
}
