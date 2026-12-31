import { ChevronRight, Globe, LoaderCircle, Play, Server, Square, X } from 'lucide-react'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useState,
} from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { removeHistoryPage, suggestedPages, useBrowserSettings } from '@/lib/browser-settings'
import type { LocalSites, Site } from '../../../../local-sites'
import { t } from '../../i18n'

const REFRESH_MS = 5_000

export type StartCandidate = {
  id: string
  label: string
  command: string
  live: boolean
  busy: boolean
  port?: number
  /** Código de salida, solo si el servidor falló. */
  exited?: number | null
}

function Icon({ src, size }: { src: string | null; size: string }) {
  const [failed, setFailed] = useState(false)
  return src && !failed ? (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: a broken icon falls back to the globe.
    <img
      src={src}
      alt=""
      referrerPolicy="no-referrer"
      // An SVG icon with a dark variant follows the app theme, not the system one.
      className={`${size} shrink-0 rounded-sm object-contain scheme-dark in-data-[theme=light]:scheme-light`}
      onError={() => setFailed(true)}
    />
  ) : (
    <Globe aria-hidden strokeWidth={1.5} className={`${size} shrink-0 text-app-muted`} />
  )
}

const rowClass =
  'flex min-w-0 flex-1 items-center gap-3 rounded-control px-2.5 py-2 text-left focus-visible:outline-app-accent'
const headingClass = 'px-2.5 pb-2 text-[11px] font-semibold uppercase tracking-wide text-app-muted'

function rowText(icon: ReactNode, title: string, detail?: ReactNode) {
  return (
    <>
      <span className="grid size-9 shrink-0 place-items-center rounded-control bg-app-elevated">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-app">{title}</span>
        {detail && <span className="block truncate text-xs text-app-muted">{detail}</span>}
      </span>
    </>
  )
}

const dot = (
  <span
    aria-hidden
    className="mr-1.5 inline-block size-1.5 rounded-full bg-app-success align-middle"
  />
)

const moveFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
  const vertical = event.key === 'ArrowDown' || event.key === 'ArrowUp'
  if (!vertical && event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  const target = document.activeElement as HTMLButtonElement
  if (!vertical && !target?.matches('[data-start-card]')) return
  event.preventDefault()
  const buttons = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
      vertical ? '[data-server-row], [data-start-card]' : '[data-start-card]',
    ),
  ]
  const index = buttons.indexOf(target)
  const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1
  const from = index < 0 && step < 0 ? 0 : index
  buttons[(from + step + buttons.length) % buttons.length]?.focus()
}

export function BrowserStartPage({
  projectId,
  visible,
  candidates,
  pending,
  onCandidate,
  onToggle,
  onOpenServer,
  onOpen,
}: {
  projectId: string
  visible: boolean
  candidates: StartCandidate[]
  pending: boolean
  onCandidate: (id: string) => void
  onToggle: (id: string) => void
  onOpenServer: (id: string, url: string) => void
  onOpen: (url: string) => void
}) {
  const browser = useBrowserSettings()
  const project = useBrowserSettings(projectId)
  const [sites, setSites] = useState<LocalSites | null>(null)
  const [othersOpen, setOthersOpen] = useState(false)

  useEffect(() => {
    if (!visible) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const load = async () => {
      try {
        if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
          const response = await fetch(
            `/api/local-sites?project=${encodeURIComponent(projectId)}`,
            {
              signal: controller.signal,
            },
          )
          const data = response.ok ? ((await response.json()) as LocalSites) : null
          if (!controller.signal.aborted && Array.isArray(data?.own) && Array.isArray(data.others))
            setSites(data)
        }
      } catch {
        // La siguiente lectura se recupera sola.
      }
      if (!controller.signal.aborted) timer = setTimeout(load, REFRESH_MS)
    }
    void load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [visible, projectId])

  const own = sites?.own ?? []
  const others = sites?.others ?? []
  const suggested = browser.recentSites ? suggestedPages(project.history) : []
  const merged = new Map(
    own.flatMap((site) => {
      const candidate = candidates.find((entry) => entry.live && entry.port === site.port)
      return candidate ? [[site.port, candidate] as const] : []
    }),
  )
  const stopped = candidates.filter((entry) => ![...merged.values()].includes(entry))

  const toggle = (candidate: StartCandidate) => {
    const Action = candidate.busy ? LoaderCircle : candidate.live ? Square : Play
    const label = candidate.live
      ? t('Stop {name}', { name: candidate.label })
      : t('Start {name}', { name: candidate.label })
    return (
      <Button
        type="button"
        size="icon-compact"
        variant="ghost"
        aria-label={label}
        title={label}
        disabled={pending}
        onClick={() => onToggle(candidate.id)}
      >
        <Action aria-hidden className={candidate.busy ? 'motion-safe:animate-spin' : undefined} />
      </Button>
    )
  }
  const siteRow = (site: Site) => {
    const candidate = merged.get(site.port)
    const host = new URL(site.url).host
    return (
      <div
        key={site.port}
        className="flex items-center gap-2 rounded-control hover:bg-app-elevated"
      >
        <button
          type="button"
          data-server-row
          data-local-site={site.port}
          className={rowClass}
          onClick={() => (candidate ? onOpenServer(candidate.id, site.url) : onOpen(site.url))}
        >
          {rowText(
            <Icon key={site.icon} src={site.icon} size="size-5" />,
            site.title || host,
            <>
              {dot}
              <span className="font-mono">{host}</span> · {site.detail}
            </>,
          )}
        </button>
        {candidate && toggle(candidate)}
      </div>
    )
  }

  const hasProject = own.length > 0 || candidates.length > 0
  const empty = !hasProject && others.length === 0 && suggested.length === 0
  return (
    <div className="flex flex-1 min-h-0 flex-col items-center overflow-y-auto">
      {!empty && (
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: the vertical toolbar moves focus between rows.
        <div
          role="toolbar"
          aria-orientation="vertical"
          aria-label={t('Browser start page')}
          className="flex w-full max-w-[680px] flex-col gap-8 px-3 pt-12 pb-10"
          onKeyDown={moveFocus}
        >
          {hasProject && (
            <section>
              <h2 className={`truncate ${headingClass}`}>
                {t('This project')}
                {sites?.label && (
                  <span className="font-normal normal-case tracking-normal"> · {sites.label}</span>
                )}
              </h2>
              <div className="rounded-control border border-app bg-app-surface p-1">
                {own.map(siteRow)}
                {stopped.map((candidate) => (
                  <div
                    key={candidate.id}
                    className="flex items-center gap-2 rounded-control hover:bg-app-elevated"
                  >
                    <button
                      type="button"
                      data-server-row
                      title={candidate.command}
                      className={rowClass}
                      onClick={() => onCandidate(candidate.id)}
                    >
                      {rowText(
                        <Server aria-hidden className="size-5 text-app-muted" />,
                        candidate.label,
                        candidate.live && candidate.port ? (
                          <>
                            {dot}
                            <span className="font-mono">:{candidate.port}</span>
                          </>
                        ) : candidate.exited != null ? (
                          <span className="text-app-error">
                            {t('Exited ({code})', { code: String(candidate.exited) })}
                          </span>
                        ) : undefined,
                      )}
                    </button>
                    {toggle(candidate)}
                  </div>
                ))}
              </div>
            </section>
          )}
          {others.length > 0 && (
            <section className={hasProject ? '-mt-6' : undefined}>
              <button
                type="button"
                data-server-row
                aria-expanded={othersOpen}
                className="mb-1 flex w-fit items-center gap-1.5 rounded-control px-2.5 py-1 text-xs text-app-muted hover:text-app focus-visible:outline-app-accent"
                onClick={() => setOthersOpen((open) => !open)}
              >
                {t('{count} running in other projects', { count: others.length })}
                <ChevronRight
                  aria-hidden
                  className={`size-3.5 transition-transform motion-reduce:transition-none ${othersOpen ? 'rotate-90' : ''}`}
                />
              </button>
              {othersOpen && others.map(siteRow)}
            </section>
          )}
          {suggested.length > 0 && (
            <section>
              <h2 className={headingClass}>{t('Suggested')}</h2>
              <div className="grid grid-cols-2 gap-2 @lg:grid-cols-4">
                {suggested.map((page) => {
                  const title = page.title || new URL(page.url).host
                  return (
                    <div key={page.url} className="group relative min-w-0">
                      <Tooltip content={page.url}>
                        <button
                          type="button"
                          data-start-card
                          className="flex h-28 w-full min-w-0 flex-col items-center justify-center gap-3.5 rounded-control px-2 text-sm text-app hover:bg-app-elevated focus-visible:outline-app-accent"
                          onClick={() => onOpen(page.url)}
                        >
                          <Icon key={page.icon} src={page.icon} size="size-8" />
                          <span className="w-full truncate text-center">{title}</span>
                        </button>
                      </Tooltip>
                      <button
                        type="button"
                        aria-label={t('Remove {title}', { title })}
                        className="absolute right-1 top-1 rounded-control p-1 text-app-muted opacity-0 hover:bg-app-hover hover:text-app focus:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100"
                        onClick={() => removeHistoryPage(projectId, page.url)}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
