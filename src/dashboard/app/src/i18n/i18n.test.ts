import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Glob } from 'bun'
import { getLanguage, isLanguage, setLanguage, t, tn } from './index'
import es from './locales/es.json'
import { SERVER_MESSAGES, serverError, serverText } from './server-messages'

afterEach(() => setLanguage('en'))

test('English is the source text and needs no catalog', () => {
  expect(getLanguage()).toBe('en')
  expect(t('Go to {title}', { title: 'Tasks' })).toBe('Go to Tasks')
  expect(tn(1, '{count} file', '{count} files')).toBe('1 file')
  expect(tn(2, '{count} file', '{count} files')).toBe('2 files')
})

test('changing language swaps the texts and a missing one stays in English', async () => {
  await setLanguage('es')
  expect(t('Search settings')).toBe(es['Search settings'])
  expect(t('Search settings')).not.toBe('Search settings')
  expect(t('A text nobody translated {n}', { n: 'x' })).toBe('A text nobody translated x')
  expect(t('constructor')).toBe('constructor')
  expect(tn(1, '{count} untranslated thing', '{count} untranslated things')).toBe(
    '1 untranslated thing',
  )
})

test('the last language chosen wins over a slower load', async () => {
  await Promise.all([setLanguage('es'), setLanguage('en')])
  expect(getLanguage()).toBe('en')
})

test('a stored value outside the list is not a language', () => {
  expect(isLanguage('es')).toBe(true)
  expect(isLanguage('xx')).toBe(false)
  expect(isLanguage(null)).toBe(false)
})

test('server errors are translated and unknown detail passes through', async () => {
  await setLanguage('es')
  expect(serverError('Task not found', 404)).toBe(es['Task not found'])
  expect(serverError('fatal: bad object HEAD', 500)).toBe('fatal: bad object HEAD')
  expect(serverError(null, 502)).toContain('502')
})

test('a server message with its data filled in is translated around it', async () => {
  await setLanguage('es')
  expect(serverText('No response from gpt-6-luna yet.')).toBe('gpt-6-luna aún no responde.')
  expect(serverText('Codex usage limit reached.')).toBe('Codex llegó a su límite de uso.')
})

test('every listed server message still exists in the server', () => {
  const root = resolve(import.meta.dir, '../../../..')
  const source = [...new Glob('**/*.ts').scanSync(root)]
    .filter((path) => !path.startsWith('dashboard/app/') && !path.includes('.test.'))
    .map((path) => readFileSync(join(root, path), 'utf8'))
    .join('\n')
  expect(
    SERVER_MESSAGES.filter((message) =>
      message.split(/\{\w+\}/).some((part) => !source.includes(part)),
    ),
  ).toEqual([])
})
