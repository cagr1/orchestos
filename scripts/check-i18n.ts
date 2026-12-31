import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Glob } from 'bun'
import { messages, parse, untranslated } from './i18n-source.ts'

type Entry = string | Record<string, string>
export type Catalogs = Record<string, Record<string, Entry>>

const holes = (text: string) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort().join(' ')

export function checkCatalogs(
  keys: Map<string, { plural: boolean }>,
  catalogs: Catalogs,
): string[] {
  const problems: string[] = []
  for (const [language, catalog] of Object.entries(catalogs)) {
    for (const [key, { plural }] of keys) {
      const entry = Object.hasOwn(catalog, key) ? catalog[key] : undefined
      if (entry === undefined) {
        problems.push(`${language}: falta "${key}"`)
        continue
      }
      if (plural && typeof entry === 'string')
        problems.push(`${language}: "${key}" necesita formas de plural`)
      if (!plural && typeof entry !== 'string')
        problems.push(`${language}: "${key}" no es un plural`)
      const forms = typeof entry === 'string' ? { other: entry } : entry
      if (plural)
        for (const form of new Intl.PluralRules(language).resolvedOptions().pluralCategories)
          if (!forms[form]) problems.push(`${language}: "${key}" sin la forma ${form}`)
      for (const value of Object.values(forms)) {
        if (!value.trim()) problems.push(`${language}: "${key}" está vacío`)
        else if (holes(value) !== holes(key))
          problems.push(`${language}: "${key}" cambia los {huecos}`)
      }
    }
    for (const key of Object.keys(catalog))
      if (!keys.has(key)) problems.push(`${language}: sobra "${key}"`)
  }
  return problems
}

export function scan(app: string) {
  const pending: string[] = []
  const errors: string[] = []
  const keys = new Map<string, { plural: boolean }>()
  for (const path of [...new Glob('**/*.{ts,tsx}').scanSync(app)].sort()) {
    if (/\.test\.|^i18n\/index|^lib\/type-scale\.ts$/.test(path)) continue
    const file = parse(readFileSync(join(app, path), 'utf8'), path)
    for (const { text, line } of untranslated(file)) pending.push(`${path}:${line} ${text}`)
    const found = messages(file)
    for (const { text, line } of found.errors) errors.push(`${path}:${line} ${text}`)
    for (const { text, plural } of found.used) {
      if (keys.has(text) && keys.get(text)?.plural !== plural)
        errors.push(`${path}: "${text}" se usa con t y con tn`)
      keys.set(text, { plural })
    }
  }
  return { pending, errors, keys }
}

if (import.meta.main) {
  const app = resolve(import.meta.dir, '../src/dashboard/app/src')
  const { pending, errors, keys } = scan(app)
  if (process.argv.includes('--list')) {
    const only = process.argv[process.argv.indexOf('--list') + 1] ?? ''
    console.log(pending.filter((entry) => entry.startsWith(only)).join('\n'))
    process.exit(0)
  }
  const locales = join(app, 'i18n/locales')
  const catalogs = Object.fromEntries(
    readdirSync(locales).map((name) => [
      name.replace('.json', ''),
      JSON.parse(readFileSync(join(locales, name), 'utf8')),
    ]),
  ) as Catalogs
  const problems = [
    ...errors,
    ...pending.map((entry) => `texto visible sin t(): ${entry}`),
    ...checkCatalogs(keys, catalogs),
  ]
  for (const problem of problems) console.error(`✗ ${problem}`)
  if (problems.length) process.exit(1)
}
