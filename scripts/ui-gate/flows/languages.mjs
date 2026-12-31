import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

/** Nombre de un icono del selector de proyecto, no un texto. */
const IDENTIFIERS = new Set(['Server'])
const locales = join(process.cwd(), 'src/dashboard/app/src/i18n/locales')
/** Vista en cada idioma: nada en inglés que el catálogo traduzca, nada idéntico al inglés con forma de frase, nada desbordado. */
export default async function languages({ page, api, step, shot, cleanup }) {
  const only = process.env.I18N_LANGS?.split(',')
  const catalogs = Object.fromEntries(
    readdirSync(locales)
      .map((name) => name.replace('.json', ''))
      .filter((name) => !only || only.includes(name))
      .map((name) => [name, JSON.parse(readFileSync(join(locales, `${name}.json`), 'utf8'))]),
  )
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-ui-languages-')))
  writeFileSync(join(root, 'README.md'), '# demo\n')
  run('git', ['init', '-q'], root)
  run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', root], process.cwd())
  const project = ((await api('/api/projects')).data ?? []).find((item) => item.path === root)
  if (!project) throw new Error(`project not registered: ${root}`)
  cleanup(async () => {
    await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    rmSync(root, { recursive: true, force: true })
  })

  const read = () =>
    page.evaluate(() => {
      const texts = new Set()
      const clipped = []
      for (const el of document.querySelectorAll('body *')) {
        if (['SCRIPT', 'STYLE', 'svg'].includes(el.tagName) || !el.checkVisibility()) continue
        for (const node of el.childNodes)
          if (node.nodeType === 3 && node.data.trim()) texts.add(node.data.trim())
        for (const name of ['aria-label', 'title', 'placeholder', 'alt'])
          if (el.getAttribute(name)) texts.add(el.getAttribute(name).trim())
        const style = getComputedStyle(el)
        if (
          el.matches('button, [role="tab"], [role="radio"], label, h1, h2, h3') &&
          el.scrollWidth > el.clientWidth + 1 &&
          style.display !== 'inline' &&
          el.clientWidth > 1 &&
          !el.closest('.truncate') &&
          !el.querySelector('.truncate')
        )
          clipped.push(el.textContent.trim().slice(0, 60))
      }
      if (document.documentElement.scrollWidth > innerWidth + 1)
        clipped.push('page scrolls sideways')
      return { texts: [...texts], clipped }
    })

  const visit = async (language, theme) => {
    const catalog = catalogs[language] ?? {}
    const l = (key) => (typeof catalog[key] === 'string' ? catalog[key] : key)
    await page.evaluate(
      ([lang, look]) => {
        localStorage.setItem('orchestos-language', lang)
        localStorage.setItem('orchestos-theme', look)
      },
      [language, theme],
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    const views = {}
    const take = async (name) => {
      await page.waitForTimeout(350)
      views[name] = await read()
      await shot(`${language}-${theme}-${name}`)
    }
    const press = (key, scope = page) =>
      scope
        .getByRole('button', { name: l(key), exact: true })
        .first()
        .click()
    await press('Dev')
    await page.getByRole('button', { name: basename(root), exact: true }).click()
    await take('dev')
    await press('Chat')
    await take('chat')
    await press('Settings')
    await page.getByText(l('Loading live settings…'), { exact: true }).waitFor({ state: 'hidden' })
    const sidebar = page.locator('aside').filter({
      has: page.getByRole('button', { name: l('Back to app'), exact: true }),
    })
    for (const section of [
      'General',
      'Appearance',
      'Keybindings',
      'Editor',
      'Browser',
      'Chat',
      'Notifications',
      'Providers',
      'API keys',
      'Model routing',
      'Executor',
      'Health',
      'Usage',
      'Storage',
      'Danger zone',
    ]) {
      const button = sidebar.getByRole('button', { name: l(section), exact: true })
      if (!(await button.count())) continue
      await button.first().click()
      await take(`settings-${section.toLowerCase().replace(' ', '-')}`)
    }
    await sidebar
      .getByRole('button', { name: basename(root), exact: true })
      .first()
      .click()
    for (const tab of [
      'General',
      'Tasks',
      'Plan',
      'Runs',
      'Instructions',
      'Skills',
      'Lessons',
      'Danger zone',
    ]) {
      const control = page.locator('main').getByText(l(tab), { exact: true })
      if (!(await control.count())) continue
      await control.first().click()
      await take(`project-${tab.toLowerCase().replace(' ', '-')}`)
    }
    return views
  }

  const english = await visit('en', 'orchestos')
  await step(
    'English opens by default and shows its views',
    Object.keys(english).length > 14,
    Object.keys(english).join(', '),
  )
  for (const [language, catalog] of Object.entries(catalogs)) {
    const themes = ['es', 'de', 'ja'].includes(language) ? ['orchestos', 'light'] : ['orchestos']
    for (const theme of themes) {
      const views = await visit(language, theme)
      await step(
        `${language} ${theme}: page declares its language`,
        (await page.evaluate(() => document.documentElement.lang)) === language,
      )
      await step(
        `${language} ${theme}: every view opens`,
        Object.keys(english).every((name) => views[name]),
        Object.keys(english)
          .filter((name) => !views[name])
          .join(', '),
      )
      const leaks = new Set()
      const clipped = new Set()
      for (const [name, { texts, clipped: cut }] of Object.entries(views)) {
        const before = new Set(english[name]?.texts)
        for (const text of texts) {
          if (IDENTIFIERS.has(text)) continue
          const entry = catalog[text]
          const translated = typeof entry === 'string' && entry !== text
          const phrase =
            before.has(text) && entry === undefined && /^[A-Z][a-z']+( [a-z']+)+[.…?]?$/.test(text)
          if (translated || phrase) leaks.add(`${name}: ${text}`)
        }
        const known = new Set(english[name]?.clipped)
        for (const text of cut) if (!known.has(text)) clipped.add(`${name}: ${text}`)
      }
      await step(
        `${language} ${theme}: nothing left in English`,
        leaks.size === 0,
        [...leaks].join(' | '),
      )
      await step(
        `${language} ${theme}: nothing cut off`,
        clipped.size === 0,
        [...clipped].join(' | '),
      )
    }
  }

  await page.evaluate(() => localStorage.removeItem('orchestos-language'))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('aside').getByRole('button', { name: 'General', exact: true }).click()
  const row = page.locator('[data-settings-anchor="language"]')
  const composer = page.locator('html')
  await row.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Español', exact: true }).click()
  await page
    .getByRole('button', { name: catalogs.es?.['Back to app'] ?? 'Volver a la app' })
    .waitFor()
  await step(
    'choosing a language repaints without reload and is saved',
    (await composer.getAttribute('lang')) === 'es' &&
      (await page.evaluate(() => localStorage.getItem('orchestos-language'))) === 'es',
  )
}
