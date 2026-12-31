import { expect, test } from 'bun:test'
import { checkCatalogs } from './check-i18n.ts'
import { messages, parse, untranslated } from './i18n-source.ts'

const visible = (source: string) => untranslated(parse(source, 'a.tsx')).map(({ text }) => text)

test('finds text a person sees outside t()', () => {
  expect(visible('const a = () => <p title="Close it">Save changes</p>')).toEqual([
    'Close it',
    'Save changes',
  ])
  expect(visible("const a = () => <p>{busy ? 'Saving' : t('Save')}</p>")).toEqual(['Saving'])
  expect(visible("showToast('Copied path', 'error')")).toEqual(['Copied path'])
  expect(visible(`const a = (n) => <p>{\`\${n} files\`}</p>`)).toHaveLength(1)
})

test('accepts translated text, brands and values', () => {
  expect(
    visible(
      "const a = () => <p title={t('Close')} className=\"flex\">{t('Save')} OrchestOS {name} · 3</p>",
    ),
  ).toEqual([])
})

test('rejects keys it cannot follow and calls frozen at load', () => {
  const errors = (source: string) => messages(parse(source, 'a.ts')).errors.length
  expect(errors(`const a = () => t(\`Hi \${name}\`)`)).toBe(1)
  expect(errors("const A = t('Hi')")).toBe(1)
  expect(errors("const A = msg('Hi'); const b = () => t(A)")).toBe(0)
})

test('catalogs must match the keys, holes and plural forms', () => {
  const keys = new Map([
    ['Go to {title}', { plural: false }],
    ['{count} files', { plural: true }],
  ])
  const good = {
    'Go to {title}': 'Перейти: {title}',
    '{count} files': { one: '{count} a', few: '{count} b', many: '{count} c', other: '{count} d' },
  }
  expect(checkCatalogs(keys, { ru: good })).toEqual([])
  expect(checkCatalogs(keys, { ru: { ...good, 'Go to {title}': 'Перейти' } })).toEqual([
    'ru: "Go to {title}" cambia los {huecos}',
  ])
  expect(checkCatalogs(keys, { ru: { ...good, Old: 'x' } })).toEqual(['ru: sobra "Old"'])
  expect(checkCatalogs(keys, { ru: { '{count} files': good['{count} files'] } })).toEqual([
    'ru: falta "Go to {title}"',
  ])
  expect(
    checkCatalogs(keys, {
      ru: { ...good, '{count} files': { one: '{count} a', other: '{count} d' } },
    }),
  ).toHaveLength(2)
})
