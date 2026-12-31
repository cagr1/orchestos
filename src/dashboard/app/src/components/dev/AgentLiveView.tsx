import { useEffect, useRef, useState } from 'react'
import { readDashboardToken } from '@/lib/dashboard-token'
import { t } from '../../i18n'

/** La pestaña que maneja el agente, solo para mirar: tapa el iframe sin desmontarlo. */
export function AgentLiveView({
  projectId,
  sessionId,
  onLive,
}: {
  projectId: string
  sessionId: string
  onLive: (live: { url: string } | null) => void
}) {
  const [frame, setFrame] = useState<string | null>(null)
  const report = useRef(onLive)
  report.current = onLive
  useEffect(() => {
    let socket: WebSocket | null = null
    let url = ''
    let showing = false
    const clear = () => {
      showing = false
      setFrame(null)
      report.current(null)
    }
    const close = () => {
      const open = socket
      socket = null
      open?.close()
      clear()
    }
    const open = () => {
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const next = new WebSocket(
        `${protocol}//${location.host}/api/preview-live?role=viewer&project=${encodeURIComponent(projectId)}&session=${encodeURIComponent(sessionId)}&t=${encodeURIComponent(readDashboardToken())}`,
      )
      socket = next
      next.onmessage = (event) => {
        if (socket !== next) return
        if (typeof event.data !== 'string') {
          setFrame(URL.createObjectURL(new Blob([event.data], { type: 'image/jpeg' })))
          // Un aviso por fotograma redibujaría el panel entero 30 veces por segundo.
          if (!showing) report.current({ url })
          showing = true
          return
        }
        // The dashboard builds these messages from validated data.
        const message = JSON.parse(event.data) as { url?: string; live?: boolean }
        if (message.live === false) {
          url = ''
          clear()
        } else if (typeof message.url === 'string') {
          url = message.url
          if (showing) report.current({ url })
        }
      }
      next.onclose = () => {
        if (socket === next) clear()
      }
    }
    const visibility = () => {
      if (document.hidden) close()
      else if (!socket) open()
    }
    document.addEventListener('visibilitychange', visibility)
    if (!document.hidden) open()
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      close()
    }
  }, [projectId, sessionId])
  useEffect(
    () => () => {
      if (frame) URL.revokeObjectURL(frame)
    },
    [frame],
  )
  return frame ? (
    <img
      src={frame}
      alt={t('Agent browser')}
      className="absolute inset-0 h-full w-full bg-app-bg object-contain"
    />
  ) : null
}
