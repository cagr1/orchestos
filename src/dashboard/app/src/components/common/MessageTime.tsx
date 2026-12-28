import { Tooltip } from '@/components/ui/tooltip'
import { formatMessageDate, parseDbTime } from '../thread/thinking'

/** Hora local del mensaje; al pasar por encima, su fecha completa. */
export function MessageTime({ at }: { at: string }) {
  const ms = parseDbTime(at)
  if (!Number.isFinite(ms)) return null
  const date = new Date(ms)
  const language = localStorage.getItem('orchestos-language') === 'es' ? 'es' : 'en'
  return (
    <Tooltip content={formatMessageDate(date, language)}>
      <time dateTime={date.toISOString()}>
        {date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      </time>
    </Tooltip>
  )
}
