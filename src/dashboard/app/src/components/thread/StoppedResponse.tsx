import { t } from '../../i18n'

export function StoppedResponse({ stopped }: { stopped?: boolean }) {
  return stopped ? <p className="mt-2 text-xs text-app-muted">{t('Response stopped')}</p> : null
}
