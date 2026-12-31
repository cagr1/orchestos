import { createElement, Fragment, type ReactNode, useSyncExternalStore } from 'react'

/** Inglés es el texto fuente y la clave; los demás son un JSON que se carga al elegirlos. */
export const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
  { value: 'zh-Hans', label: '简体中文' },
  { value: 'ru', label: 'Русский' },
] as const

export type Language = (typeof LANGUAGES)[number]['value']
type Entry = string | Partial<Record<Intl.LDMLPluralRule, string>>
type Catalog = Record<string, Entry>
type Values = Record<string, string | number>

const STORAGE_KEY = 'orchestos-language'
const loaders: Record<Exclude<Language, 'en'>, () => Promise<{ default: Catalog }>> = {
  es: () => import('./locales/es.json') as Promise<{ default: Catalog }>,
  fr: () => import('./locales/fr.json') as Promise<{ default: Catalog }>,
  de: () => import('./locales/de.json') as Promise<{ default: Catalog }>,
  'pt-BR': () => import('./locales/pt-BR.json') as Promise<{ default: Catalog }>,
  ja: () => import('./locales/ja.json') as Promise<{ default: Catalog }>,
  ko: () => import('./locales/ko.json') as Promise<{ default: Catalog }>,
  'zh-Hans': () => import('./locales/zh-Hans.json') as Promise<{ default: Catalog }>,
  ru: () => import('./locales/ru.json') as Promise<{ default: Catalog }>,
}

let active: Language = 'en'
let catalog: Catalog = {}
let requested = 0
const listeners = new Set<() => void>()

export const isLanguage = (value: unknown): value is Language =>
  LANGUAGES.some((language) => language.value === value)

function fill(text: string, values?: Values): string {
  if (!values) return text
  return text.replace(/\{(\w+)\}/g, (hole, name: string) => {
    const value = values[name]
    if (value === undefined) return hole
    return typeof value === 'number' ? value.toLocaleString(active) : value
  })
}

/** Traduce al pintar. En una constante de módulo se declara con `msg` y se traduce donde se usa. */
export function t(text: string, values?: Values): string {
  const entry = Object.hasOwn(catalog, text) ? catalog[text] : undefined
  return fill(typeof entry === 'string' ? entry : text, values)
}

/** Plural: `one` y `other` son literales en inglés; la clave del catálogo es `other`. */
export function tn(count: number, one: string, other: string, values?: Values): string {
  const entry = Object.hasOwn(catalog, other) ? catalog[other] : undefined
  const form = new Intl.PluralRules(entry ? active : 'en').select(count)
  const text =
    typeof entry === 'string'
      ? entry
      : (entry?.[form] ?? entry?.other ?? (form === 'one' ? one : other))
  return fill(text, { count, ...values })
}

/** Como `t`, con elementos en los huecos: la frase se traduce entera y cada idioma los ordena. */
export function tx(text: string, elements: Record<string, ReactNode>): ReactNode {
  return t(text)
    .split(/(\{\w+\})/)
    .map((part, index) =>
      createElement(Fragment, { key: index }, elements[part.slice(1, -1)] ?? part),
    )
}

export const msg = (text: string): string => text

export const getLanguage = (): Language => active

export async function setLanguage(next: Language): Promise<void> {
  const request = ++requested
  const loaded = next === 'en' ? {} : (await loaders[next]()).default
  if (request !== requested) return
  active = next
  catalog = loaded
  if (typeof document !== 'undefined') document.documentElement.lang = next
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch {
    // Sin almacenamiento el idioma dura lo que dura la página.
  }
  for (const listener of listeners) listener()
}

export async function restoreLanguage(): Promise<void> {
  let saved: string | null = null
  try {
    saved = localStorage.getItem(STORAGE_KEY)
  } catch {
    return
  }
  if (isLanguage(saved) && saved !== 'en') await setLanguage(saved)
}

/** Lo llaman `App` y todo componente con `memo`: sin suscribirse no se repinta al cambiar de idioma. */
export function useLanguage(): Language {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getLanguage,
    getLanguage,
  )
}
