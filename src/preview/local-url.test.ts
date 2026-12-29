import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { localPreviewUrl, referenceUrl } from './local-url.ts'
import { previewDir } from './paths.ts'

test('only local http(s) Preview URLs are accepted', () => {
  for (const input of [
    'localhost:3000',
    'http://127.0.0.1:5173/x',
    'http://[::1]:8080',
    'http://app.localhost',
  ])
    expect(localPreviewUrl(input)).toBe(
      new URL(input.startsWith('http') ? input : `http://${input}`).href,
    )
  for (const input of [
    'https://example.com',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'http://localhost.evil.com',
    '',
    'http://localhost@evil.com',
    'http://[::2]',
  ])
    expect(localPreviewUrl(input)).toBeNull()
  for (const id of ['../x', 'a/b', 'a\\b', '']) expect(() => previewDir(id)).toThrow()
  expect(previewDir('project-1')).toEndWith(join('previews', 'project-1'))
})

test('reference URLs accept public HTTP(S) hosts and reject private addresses', () => {
  for (const input of [
    ' https://example.com/reference ',
    'http://localhost:3000',
    'http://8.8.8.8',
    'http://100.128.0.1',
    'http://172.32.0.1',
    'http://[2606:4700::1111]',
  ])
    expect(referenceUrl(input)).toBe(new URL(input.trim()).href)

  for (const input of [
    'ftp://example.com',
    'file:///tmp/reference',
    'http://intranet',
    'http://intranet.',
    'http://0.0.0.0',
    'http://10.0.0.1',
    'http://0x0a000001',
    'http://100.64.0.1',
    'http://100.127.255.254',
    'http://127.0.0.2',
    'http://169.254.0.1',
    'http://172.16.0.1',
    'http://172.31.255.254',
    'http://192.168.0.1',
    'http://[fc00::1]',
    'http://[fd00::1]',
    'http://[fe80::1]',
    'http://[febf::1]',
    'http://[::ffff:192.168.0.1]',
  ])
    expect(referenceUrl(input)).toBeNull()
})

test('USO.102: a reference URL without scheme is https; local network names are not public', () => {
  expect(referenceUrl('www.exosat.com')).toBe('https://www.exosat.com/')
  for (const host of ['printer.local', 'nas.lan', 'api.internal', 'router.home.arpa'])
    expect(referenceUrl(`http://${host}/`)).toBeNull()
})
