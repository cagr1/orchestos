import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { z } from '../boundary/index.ts'
import { waitForVisibleContent } from './page-wait.ts'
import type { WebBrowser } from './web.ts'

export const deadClickSchema = z.object({
  page: z.string(),
  width: z.number(),
  label: z.string(),
  /** Nombre de archivo dentro de `outDir`. */
  shot: z.string().optional(),
})
export type DeadClick = z.infer<typeof deadClickSchema>

export interface ClickReport {
  dead: DeadClick[]
  clicked: number
  /** Sin respuesta clara o sin poder pulsarse: nunca se cuentan como muertos. */
  unknown: number
  /** Los que no se llegaron a probar por tiempo o por tope. */
  skipped: number
}

export interface DeadClickOptions {
  outDir: string
  pages?: string[]
  remainingMs?(): number
  totalMs?: number
  /** Espera de una respuesta tras el clic. PostHog da 2500 ms a un cambio del DOM. */
  responseMs?: number
}

const BUTTONS =
  'button, summary, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], input[type="button"]'
const DESTRUCTIVE =
  /\b(borrar|eliminar|vaciar|pagar|salir|cerrar sesi[oó]n|delete|remove|pay|log ?out|sign ?out)\b/i
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]
const MAX_PER_VIEW = 24
const PARALLEL = 6
const LOAD_MS = 8_000
const PINNED_MS = 1_000
const PROBE_MS = 25_000
const QUIET_MS = 400
const QUIET_MAX_MS = 1_200
const LEARN_MS = 600
const SKIM_STOPS = 8
const POLL_MS = 50

export const isClickShot = (name: string) => /^click-\d{1,2}\.png$/.test(name)

interface Target {
  index: number
  /** Otra carga puede montar los botones en otro orden: si no coincide, no se pulsa. */
  identity: string
}

interface Candidate extends Target {
  label: string
  /** Vecinos, del más cercano al más lejano. */
  siblings: Target[]
}

type Verdict = 'alive' | 'dead' | 'unknown'

/** Corre en la página: un botón por etiqueta y aspecto, sin envíos ni opciones ya marcadas. */
function listButtons([selector, destructive]: [string, string]): Candidate[] {
  const all = Array.from(document.querySelectorAll<HTMLElement>(selector))
  const usable = (element: HTMLElement) => {
    const box = element.getBoundingClientRect()
    return (
      box.width > 0 &&
      box.height > 0 &&
      getComputedStyle(element).visibility === 'visible' &&
      !element.matches(':disabled, [aria-disabled="true"], [inert], [inert] *')
    )
  }
  const label = (element: HTMLElement) =>
    (
      element.getAttribute('aria-label') ||
      element.innerText ||
      element.getAttribute('value') ||
      element.getAttribute('title') ||
      element.querySelector('img')?.alt ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80)
  const submits = (element: HTMLElement) =>
    element instanceof HTMLButtonElement && !!element.form && element.type !== 'button'
  const forbidden = new RegExp(destructive, 'i')
  const allowed = (element: HTMLElement) =>
    usable(element) && !submits(element) && !forbidden.test(label(element))
  const target = (index: number) => ({
    index,
    identity: `${all[index]?.getAttribute('aria-label') ?? ''}|${all[index]?.textContent ?? ''}`,
  })
  const seen = new Set<string>()
  const found: Candidate[] = []
  for (const [index, element] of all.entries()) {
    if (!allowed(element)) continue
    if (element.matches('[aria-selected="true"], [aria-current]:not([aria-current="false"])'))
      continue
    const name = label(element)
    const key = `${element.tagName}|${name}|${element.className}`
    if (seen.has(key)) continue
    seen.add(key)
    const siblings: number[] = []
    let scope = element.parentElement
    for (let up = 0; scope && scope !== document.body && up < 3 && !siblings.length; up++) {
      for (const [other, candidate] of all.entries())
        if (other !== index && scope.contains(candidate) && allowed(candidate)) siblings.push(other)
      scope = scope.parentElement
    }
    siblings.sort((a, b) => Math.abs(a - index) - Math.abs(b - index))
    found.push({ ...target(index), label: name, siblings: siblings.slice(0, 2).map(target) })
  }
  return found
}

interface Watch {
  signals: string[]
  changedAt: number
  /** Lo que ya cambiaba solo antes del clic (una animación continua): sus cambios no son respuesta. */
  ambient: Map<Node, Set<string>>
  learning: boolean
  clicked: EventTarget[]
}
type Watched = Window & { __clickWatch?: Watch }

/** Corre antes que la página: anota todo lo que un clic puede provocar, se vea o no. */
function installWatch() {
  const watch: Watch = {
    signals: [],
    changedAt: performance.now(),
    ambient: new Map(),
    learning: false,
    clicked: [],
  }
  ;(window as Watched).__clickWatch = watch
  const mark = (signal: string) => {
    watch.changedAt = performance.now()
    if (watch.signals.length < 20) watch.signals.push(signal)
  }
  const observer = new MutationObserver((records) => {
    for (const { target, type, attributeName } of records) {
      const kind = attributeName ?? type
      const known = watch.ambient.get(target)
      if (watch.learning) watch.ambient.set(target, (known ?? new Set()).add(kind))
      else if (!known?.has(kind)) mark('dom')
    }
  })
  const observe = (root: Node) =>
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    })
  observe(document)
  // Llamar cuenta aunque no se note: "volver arriba" ya arriba, o copiar al portapapeles, no están muertos.
  const wrap = (owner: object | undefined, name: string) => {
    const original = owner && Reflect.get(owner, name)
    if (!owner || typeof original !== 'function') return
    try {
      Reflect.set(owner, name, function (this: unknown, ...args: unknown[]) {
        mark(name)
        const result = Reflect.apply(original, this, args)
        if (name === 'attachShadow') observe(result as ShadowRoot)
        return result
      })
    } catch {}
  }
  for (const name of ['scrollTo', 'scrollBy', 'scroll', 'open', 'print', 'postMessage'])
    wrap(window, name)
  for (const name of [
    'attachShadow',
    'scrollTo',
    'scrollBy',
    'scroll',
    'scrollIntoView',
    'animate',
    'requestFullscreen',
  ])
    wrap(Element.prototype, name)
  for (const name of ['play', 'pause']) wrap(HTMLMediaElement.prototype, name)
  for (const name of ['setItem', 'removeItem', 'clear']) wrap(Storage.prototype, name)
  for (const name of ['write', 'writeText']) wrap(window.Clipboard?.prototype, name)
  wrap(Navigator.prototype, 'share')
  wrap(Navigator.prototype, 'vibrate')
  wrap(window.AudioScheduledSourceNode?.prototype, 'start')
  wrap(window.SpeechSynthesis?.prototype, 'speak')
  window.addEventListener(
    'click',
    (event) => {
      watch.clicked = event.composedPath() as EventTarget[]
    },
    true,
  )
  for (const type of ['scroll', 'input', 'change', 'beforetoggle', 'toggle', 'fullscreenchange'])
    document.addEventListener(type, () => mark(type), true)
}

/** Lo que no pasa por el DOM ni por una llamada vigilada. */
function readState() {
  return JSON.stringify([
    location.href,
    window.scrollX,
    window.scrollY,
    // Lo que solo muestra el CSS (`button:focus + p`) no muta el DOM.
    document.body.innerText,
    Array.from(document.querySelectorAll('input, textarea, select'), (field) => [
      (field as HTMLInputElement).value,
      (field as HTMLInputElement).checked,
    ]),
  ])
}

/** Baja a saltos para que aparezca lo que se monta al hacer scroll; recorrerla entera gastaría el tiempo de los clics. */
async function skim(page: Page): Promise<void> {
  for (let stop = 1; stop <= SKIM_STOPS; stop++) {
    await page.evaluate(
      (part) => window.scrollTo(0, document.documentElement.scrollHeight * part),
      stop / SKIM_STOPS,
    )
    await page.waitForTimeout(150)
  }
}

interface Probe {
  url: string
  browser: WebBrowser
  viewport: { width: number; height: number }
  responseMs: number
  /** Una portada fijada con `position: fixed` parece un loader que nunca se va: se espera una sola vez. */
  loadMs: number
}

/** Páginas ya pulsadas: desde ahí nada sale del sitio, y la petición cuenta igual como respuesta. */
const armed = new WeakSet<Page>()

async function openPage(
  { url, browser, viewport, loadMs }: Probe,
  keep: (page: Page) => void,
): Promise<Page> {
  const page = await browser.newPage(viewport)
  keep(page)
  try {
    const origin = new URL(url).origin
    await page.context().route('**/*', (route) => {
      const request = route.request()
      const safe = ['GET', 'HEAD', 'OPTIONS'].includes(request.method())
      return new URL(request.url()).origin === origin || (safe && !armed.has(page))
        ? route.continue().catch(() => {})
        : route.abort('aborted').catch(() => {})
    })
    await page.addInitScript(installWatch)
    await page.goto(url, { waitUntil: 'load', timeout: 15_000 })
    await waitForVisibleContent(page, { pollMs: 250, maxMs: loadMs })
    return page
  } catch (error) {
    await page
      .context()
      .close()
      .catch(() => {})
    throw error
  }
}

/** Espera a que la página se calme; si no para, aprende qué cambia sola. */
async function settle(page: Page): Promise<void> {
  const calm = async () => {
    for (let waited = 0; waited <= QUIET_MAX_MS; waited += POLL_MS * 2) {
      const quiet = await page.evaluate(
        (ms) => performance.now() - ((window as Watched).__clickWatch?.changedAt ?? 0) >= ms,
        QUIET_MS,
      )
      if (quiet) return true
      await page.waitForTimeout(POLL_MS * 2)
    }
    return false
  }
  if (await calm()) return
  const learn = (learning: boolean) =>
    page.evaluate((on) => {
      const watch = (window as Watched).__clickWatch
      if (watch) watch.learning = on
    }, learning)
  await learn(true)
  await page.waitForTimeout(LEARN_MS)
  await learn(false)
}

/** Lo que se anima solo en la misma sección puede ser justo lo que el botón gobierna. */
const ambientNearby = (element: Element) => {
  const section = element.closest('section, header, footer, nav, aside, dialog, article, main')
  const { ambient } = (window as Watched).__clickWatch ?? {}
  return !!section && [...(ambient?.keys() ?? [])].some((node) => section.contains(node))
}

/** Lo que se ve de cada lienzo, marco o vídeo. */
function opaqueBoxes() {
  return Array.from(document.querySelectorAll('canvas, iframe, video'))
    .map((element) => {
      const box = element.getBoundingClientRect()
      const x = Math.max(0, box.left)
      const y = Math.max(0, box.top)
      const width = Math.min(innerWidth, box.right) - x
      const height = Math.min(innerHeight, box.bottom) - y
      return { x, y, width, height }
    })
    .filter(({ width, height }) => width >= 1 && height >= 1)
}

async function press(
  page: Page,
  { index, identity }: Target,
  responseMs: number,
): Promise<Verdict> {
  const target = page.locator(BUTTONS).nth(index)
  const found = await target.evaluate(
    (element) => `${element.getAttribute('aria-label') ?? ''}|${element.textContent ?? ''}`,
  )
  if (found !== identity) return 'unknown'
  await target.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  // El ratón llega antes de vigilar: lo que cambie al pasar por encima no es respuesta al clic.
  for (let tries = 0; ; tries++) {
    await target.hover({ timeout: 2_000 })
    await settle(page)
    // Una página que fija secciones al bajar mueve el botón después de apuntarle.
    if (await target.evaluate((element) => element.matches(':hover'))) break
    if (tries === 2) return 'unknown'
  }
  // Un lienzo, un vídeo o un marco pueden responder sin tocar el DOM.
  const opaque = await page.evaluate(opaqueBoxes)
  const capture = () => Promise.all(opaque.map((clip) => page.screenshot({ clip })))
  const before = await capture()
  const state = await page.evaluate(readState)
  let outside = false
  const heard = () => {
    outside = true
  }
  const context = page.context()
  page.on('dialog', (dialog) => {
    heard()
    void dialog.dismiss().catch(() => {})
  })
  for (const event of ['download', 'filechooser', 'framenavigated', 'crash', 'close'] as const)
    page.on(event as 'download', heard)
  context.on('page', heard)
  context.on('request', heard)
  await page.evaluate(() => {
    const watch = (window as Watched).__clickWatch
    if (watch) {
      watch.signals = []
      watch.clicked = []
    }
  })
  armed.add(page)
  await page.mouse.down()
  await page.mouse.up()
  const focusMoved = () =>
    target.evaluate(
      (element) =>
        document.activeElement !== null &&
        document.activeElement !== document.body &&
        !document.activeElement.contains(element) &&
        !element.contains(document.activeElement),
    )
  const until = performance.now() + responseMs
  while (performance.now() < until) {
    if (outside) return 'alive'
    const now = await page
      .evaluate(() => (window as Watched).__clickWatch?.signals.length ?? 1)
      .catch(() => 1)
    if (now > 0) return 'alive'
    // Si la página ya no contesta es que navegó: eso también es responder.
    if ((await page.evaluate(readState).catch(() => '')) !== state) return 'alive'
    if (await focusMoved().catch(() => true)) return 'alive'
    await page.waitForTimeout(POLL_MS)
  }
  const received = await target.evaluate(
    (element) => (window as Watched).__clickWatch?.clicked.includes(element) ?? false,
  )
  if (!received) return 'unknown'
  const after = await capture()
  if (before.some((image, box) => !after[box]?.equals(image))) return 'unknown'
  return (await target.evaluate(ambientNearby)) ? 'unknown' : 'dead'
}

async function probe(
  options: Probe,
  candidate: Candidate,
  keep: (page: Page) => void,
): Promise<{ verdict: Verdict; shot?: Buffer }> {
  const attempt = async (first?: Target) => {
    const page = await openPage(options, keep)
    try {
      if (first !== undefined && (await press(page, first, options.responseMs)) !== 'alive')
        return { verdict: 'dead' as const }
      const verdict = await press(page, candidate, options.responseMs)
      if (verdict !== 'dead') return { verdict }
      // Marcado en la captura: un botón sin nombre no se encuentra de otro modo.
      await page
        .locator(BUTTONS)
        .nth(candidate.index)
        .evaluate((element) => {
          element.style.setProperty('outline', '3px solid #e5484d', 'important')
          element.style.setProperty('outline-offset', '3px', 'important')
        })
        .catch(() => {})
      return { verdict, shot: await page.screenshot() }
    } finally {
      await page
        .context()
        .close()
        .catch(() => {})
    }
  }
  const alone = await attempt()
  if (alone.verdict !== 'dead') return alone
  // El filtro ya elegido o "anterior" en la primera foto no hacen nada hasta que se pulsa a su vecino.
  for (const sibling of candidate.siblings) {
    const after = await attempt(sibling).catch(() => ({ verdict: 'unknown' as const }))
    if (after.verdict !== 'dead') return after
  }
  return alone
}

async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('out of time')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** Pulsa cada botón visible en una carga limpia. Informativo; nunca lanza. */
export async function findDeadClicks(
  base: string,
  browser: WebBrowser,
  {
    outDir,
    pages,
    remainingMs = () => Infinity,
    totalMs = 60_000,
    responseMs = 2_500,
  }: DeadClickOptions,
): Promise<ClickReport> {
  const report: ClickReport = { dead: [], clicked: 0, unknown: 0, skipped: 0 }
  const endsAt = performance.now() + totalMs
  const left = () => Math.floor(Math.min(endsAt - performance.now(), remainingMs()))
  const views = (pages?.length ? [...new Set(pages)] : ['/']).flatMap((path) =>
    VIEWPORTS.map((viewport) => ({ path, viewport })),
  )
  const queue: Array<{ path: string; options: Probe; candidate: Candidate }> = []
  const opened = new Set<Page>()
  const guarded = async <T>(work: (keep: (page: Page) => void) => Promise<T>) => {
    const mine: Page[] = []
    try {
      return await within(
        work((page) => {
          mine.push(page)
          opened.add(page)
        }),
        Math.max(1, Math.min(PROBE_MS, left())),
      )
    } finally {
      for (const page of mine) {
        opened.delete(page)
        void page
          .context()
          .close()
          .catch(() => {})
      }
    }
  }
  const inParallel = async <T>(items: T[], run: (item: T) => Promise<void>) => {
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        for (let item = items.shift(); item; item = items.shift()) await run(item)
      }),
    )
  }
  await inParallel([...views], async ({ path, viewport }) => {
    const options = {
      url: new URL(path, base).href,
      browser,
      viewport,
      responseMs,
      loadMs: LOAD_MS,
    }
    if (left() <= 0) return
    try {
      const candidates = await guarded(async (keep) => {
        const started = performance.now()
        const page = await openPage(options, keep)
        if (performance.now() - started >= LOAD_MS) options.loadMs = PINNED_MS
        await skim(page)
        return page.evaluate(listButtons, [BUTTONS, DESTRUCTIVE.source] as [string, string])
      })
      report.skipped += Math.max(0, candidates.length - MAX_PER_VIEW)
      for (const candidate of candidates.slice(0, MAX_PER_VIEW))
        queue.push({ path, options, candidate })
    } catch {
      report.unknown++
    }
  })
  const dead: Array<DeadClick & { image?: Buffer }> = []
  await inParallel(queue, async ({ path, options, candidate }) => {
    if (left() <= 0) {
      report.skipped++
      return
    }
    try {
      const { verdict, shot } = await guarded((keep) => probe(options, candidate, keep))
      report.clicked++
      if (verdict === 'unknown') report.unknown++
      if (verdict === 'dead')
        dead.push({
          page: path,
          width: options.viewport.width,
          label: candidate.label,
          image: shot,
        })
    } catch {
      report.unknown++
    }
  })
  dead.sort(
    (a, b) => a.page.localeCompare(b.page) || a.label.localeCompare(b.label) || a.width - b.width,
  )
  for (const [index, { image, ...entry }] of dead.entries()) {
    if (image && index < 99) {
      const shot = `click-${index + 1}.png`
      try {
        mkdirSync(outDir, { recursive: true })
        writeFileSync(join(outDir, shot), image)
        entry.shot = shot
      } catch {}
    }
    report.dead.push(entry)
  }
  return report
}
