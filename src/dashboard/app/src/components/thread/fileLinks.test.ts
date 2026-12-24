import { expect, test } from 'bun:test'
import { externalUrl, pathCandidate, projectHasFile } from './fileLinks'

test('una ruta se reconoce sin su línea y relativa al proyecto', () => {
  expect(pathCandidate('src/a.ts:12', '/repo')).toBe('src/a.ts')
  expect(pathCandidate('src/a.ts:12:4', '/repo')).toBe('src/a.ts')
  expect(pathCandidate('/repo/src/a.ts', '/repo')).toBe('src/a.ts')
  expect(pathCandidate('./README.md')).toBe('README.md')
  expect(pathCandidate('bun run test', '/repo')).toBeNull()
  expect(pathCandidate('/etc/hosts', '/repo')).toBeNull()
  expect(pathCandidate('useState', '/repo')).toBeNull()
})

test('solo una URL http(s) completa es enlace', () => {
  expect(externalUrl('https://example.com/a')).toBe('https://example.com/a')
  expect(externalUrl('http://localhost:4242')).toBe('http://localhost:4242')
  expect(externalUrl('javascript:alert(1)')).toBeNull()
  expect(externalUrl('mailto:a@b.c')).toBeNull()
  expect(externalUrl('https://')).toBeNull()
  expect(externalUrl('see https://example.com')).toBeNull()
})

test('solo pide las carpetas de la ruta y para en la que no existe', async () => {
  const asked: string[] = []
  const tree: Record<string, [string, boolean][]> = {
    '': [
      ['src', true],
      ['index.html', false],
    ],
    src: [['src/main.js', false]],
  }
  const has = (path: string) =>
    projectHasFile(path, async (name) => {
      asked.push(name)
      return new Map(tree[name])
    })
  expect(await has('index.html')).toBe(true)
  expect(await has('src/main.js')).toBe(true)
  expect(await has('src')).toBe(false)
  asked.length = 0
  expect(await has('nope/deep/a.js')).toBe(false)
  expect(asked).toEqual([''])
})
