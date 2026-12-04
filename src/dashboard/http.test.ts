import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serveStatic, withApiNoStore } from './http.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('serveStatic', () => {
  test('does not cache the app shell or its bundle', async () => {
    const appDir = mkdtempSync(join(tmpdir(), 'orchestos-static-'))
    roots.push(appDir)
    mkdirSync(join(appDir, 'dist'))
    writeFileSync(join(appDir, 'index.html'), '<html></html>')
    writeFileSync(join(appDir, 'dist', 'main.js'), 'console.log("ok")')
    const shell = serveStatic('/', appDir)
    const bundle = serveStatic('/app/dist/main.js', appDir)
    expect(shell.status).toBe(200)
    expect(shell.headers.get('cache-control')).toBe('no-cache')
    expect(bundle.status).toBe(200)
    expect(bundle.headers.get('cache-control')).toBe('no-cache')
  })
})

describe('withApiNoStore', () => {
  test('marks API errors as non-cacheable', async () => {
    const response = withApiNoStore(new Response('missing', { status: 410 }), '/api/explorer/tree')
    expect(response.status).toBe(410)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  test('preserves an existing Cache-Control header', () => {
    const response = withApiNoStore(
      new Response('ok', { headers: { 'Cache-Control': 'private, max-age=30' } }),
      '/api/projects',
    )
    expect(response.headers.get('cache-control')).toBe('private, max-age=30')
  })

  test('leaves app cache headers unchanged', () => {
    const response = withApiNoStore(
      new Response('app', { headers: { 'Cache-Control': 'no-cache' } }),
      '/app/dist/main.js',
    )
    expect(response.headers.get('cache-control')).toBe('no-cache')
  })
})
