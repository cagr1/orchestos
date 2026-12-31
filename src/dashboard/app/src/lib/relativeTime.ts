import { getLanguage } from '../i18n'
export function relativeTime(date: string, now = Date.now()): string {
  const at = Date.parse(date)
  if (Number.isNaN(at)) return ''
  const seconds = Math.round((at - now) / 1000)
  const format = new Intl.RelativeTimeFormat(getLanguage(), { numeric: 'auto' })
  if (Math.abs(seconds) < 60) return format.format(seconds, 'second')
  if (Math.abs(seconds) < 3600) return format.format(Math.round(seconds / 60), 'minute')
  if (Math.abs(seconds) < 86400) return format.format(Math.round(seconds / 3600), 'hour')
  return format.format(Math.round(seconds / 86400), 'day')
}
