import { Tooltip } from '@/components/ui/tooltip'
import { getLanguage } from '../../i18n'
import { formatMessageDate, parseDbTime } from '../thread/thinking'

/** Hora local del mensaje; al pasar por encima, su fecha completa. */
export function MessageTime({ at }: { at: string }) {
  const ms = parseDbTime(at)
  if (!Number.isFinite(ms)) return null
  const date = new Date(ms)
  return (
    <Tooltip content={formatMessageDate(date, getLanguage())}>
      <time dateTime={date.toISOString()}>
        {date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      </time>
    </Tooltip>
  )
}
