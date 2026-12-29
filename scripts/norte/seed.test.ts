import { afterEach, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { addRecall } from './run.mjs'
import { confirmedFailures, copyTree, environmentFailure, hashTree, mutate, seed } from './seed.mjs'

const temps: string[] = []
afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function fixture(files: Record<string, string>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'seed-test-'))
  temps.push(dir)
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true })
    await writeFile(path.join(dir, name), content)
  }
  return dir
}
const read = (dir: string, name: string) => readFile(path.join(dir, name), 'utf8')

const site = {
  'index.html':
    '<meta content="og.png"><h1>Hola <b>campo</b></h1><a href="otra.html#x">ir</a><img src="img/a.png"><button onclick="go()">x</button>',
  'otra.html': '<p>otra</p>',
  'img/a.png': 'png',
  'og.png': 'png',
}

test('image borra la imagen pintada, no la de <meta>', async () => {
  const dir = await fixture(site)
  expect(await mutate(dir, 'image', 'h')).toEqual({ target: path.join('img', 'a.png') })
  expect(existsSync(path.join(dir, 'img/a.png'))).toBe(false)
})

test('route rompe el destino y conserva el ancla', async () => {
  const dir = await fixture(site)
  await mutate(dir, 'route', 'h')
  expect(await read(dir, 'index.html')).toContain('href="otra-seed-broken.html#x"')
})

test('handler quita onclick; en TS conserva el tipo del evento y la expresión de onClick', async () => {
  const html = await fixture(site)
  await mutate(html, 'handler', 'h')
  expect(await read(html, 'index.html')).toContain('<button>x</button>')
  const listener = await fixture({ 'src/a.ts': "d.addEventListener('click', done)" })
  await mutate(listener, 'handler', 'h')
  expect(await read(listener, 'src/a.ts')).toBe(
    "d.addEventListener('__seeded__' as string as 'click', done)",
  )
  const jsx = await fixture({ 'src/a.tsx': '<b onClick={() => { go("}") }}>x</b>' })
  await mutate(jsx, 'handler', 'h')
  expect(await read(jsx, 'src/a.tsx')).toBe(
    '<b onClick={Math.random() > 2 ? (() => { go("}") }) : undefined}>x</b>',
  )
})

test('text cambia el texto del criterio; sin criterio, el <h1>', async () => {
  const dir = await fixture(site)
  const tasks = [{ acceptance_criteria: [{ kind: 'dom', selector: 'p', contains: 'otra</p>' }] }]
  await mutate(dir, 'text', 'h', tasks)
  expect(await read(dir, 'otra.html')).toBe('<p>XSEEDX')
  await mutate(dir, 'text', 'h')
  expect(await read(dir, 'index.html')).toContain('<h1>XSEEDX <b>')
})

test('lo que no aplica queda skipped', async () => {
  const dir = await fixture({ 'a.js': '1' })
  for (const kind of ['image', 'route', 'handler', 'text'])
    expect((await mutate(dir, kind, 'h')).skipped).toBeString()
})

test('la copia no escribe en el original por un enlace absoluto', async () => {
  const dir = await fixture({ 'real/a.txt': 'a' })
  await symlink(path.join(dir, 'real'), path.join(dir, 'link'))
  const to = await fixture({})
  await copyTree(dir, to)
  await writeFile(path.join(to, 'link/a.txt'), 'b')
  expect(await read(dir, 'real/a.txt')).toBe('a')
  expect(await read(to, 'real/a.txt')).toBe('b')
})

test('base rota: recall null y no se siembra', async () => {
  const dir = await fixture(site)
  let runs = 0
  const { report } = await seed(dir, {
    out: await fixture({}),
    ladder: async () => {
      runs++
      return [{ by: 'build', reason: 'boom', environment: null }]
    },
  })
  expect(report).toMatchObject({ baseline: 'fail', recall: null, mutations: [] })
  expect(report.reason).toContain('boom')
  expect(runs).toBe(2)
})

test('error de entorno fuera del denominador, entrada intacta y mismas mutaciones', async () => {
  const dir = await fixture(site)
  const before = await hashTree(dir)
  const roots: string[] = []
  const ladder = async (root: string) => {
    roots.push(root)
    if (!existsSync(path.join(root, 'img/a.png')))
      return [{ by: 'verify-web', reason: 'no browser', environment: 'no browser' }]
    const broken = (await read(root, 'index.html')).includes('seed-broken')
    return broken ? [{ by: 'verify-web', reason: '404', environment: null }] : []
  }
  const out = await fixture({})
  const first = (await seed(dir, { out, ladder })).report
  expect(first).toMatchObject({ baseline: 'pass', seeded: 4, caught: 1, errors: 1, recall: 1 / 3 })
  expect(JSON.parse(await read(out, 'recall.json'))).toEqual(first)
  expect((await seed(dir, { out, ladder })).report.mutations).toEqual(first.mutations)
  expect(await hashTree(dir)).toBe(before)
  expect(roots.every((root) => !existsSync(root))).toBe(true)
})

test('navegador caído, plazo y red son del entorno', () => {
  const base = { cmd: 'verify-web.ts', stdout: '', stderr: '', exitCode: 0, elapsedMs: 1 }
  expect(environmentFailure(base)).toBeNull()
  expect(environmentFailure({ ...base, exitCode: 69 })).toBeString()
  expect(environmentFailure({ ...base, stdout: 'SKIPPED — browser unavailable: x' })).toBeString()
  expect(environmentFailure({ ...base, timedOut: true })).toBeString()
  expect(environmentFailure({ ...base, exitCode: 1, stderr: 'ENOTFOUND' })).toBeString()
})

test('NORTE: un fallo de la siembra se anota sin tocar el veredicto', async () => {
  const result: Record<string, unknown> = { verdict: 'pass' }
  await addRecall(result, '/nada', await fixture({}), async () => {
    throw new Error('sin bun')
  })
  expect(result).toEqual({ verdict: 'pass', recall: { error: 'sin bun' } })
})

test('no siembra lo que nadie notaría: eventos del sistema ni la copia de la raíz que no se sirve', async () => {
  const quiet = await fixture({
    'app.js': "addEventListener('resize', a); addEventListener('error', b)",
  })
  expect(await mutate(quiet, 'handler', 'h')).toMatchObject({ skipped: expect.any(String) })
  const vite = await fixture({
    'index.html': '<img src="/pic.webp">',
    'pic.webp': 'root',
    'public/pic.webp': 'served',
  })
  expect(await mutate(vite, 'image', 'h')).toEqual({ target: path.join('public', 'pic.webp') })
  expect(existsSync(path.join(vite, 'pic.webp'))).toBe(true)
})

test('con tareas, solo siembra en lo que ellas hicieron, y nunca en un comentario', async () => {
  const site = await fixture({
    'mine.html': '<!-- <a href="other.html"><img src="a.png"></a> --><p>x</p>',
    'other.html': '<a href="mine.html">x</a><img src="a.png">',
    'a.png': 'a',
  })
  const tasks = [{ id: 't', output: ['mine.html'] }] as never[]
  for (const kind of ['image', 'route'])
    expect(await mutate(site, kind, 'h', tasks)).toMatchObject({ skipped: expect.any(String) })
  expect(await mutate(site, 'route', 'h')).toEqual({ target: 'other.html: mine.html' })
})

test('la copia no comparte unas dependencias enlazadas desde fuera', async () => {
  const shared = await fixture({ 'dep/index.js': 'original' })
  const app = await fixture({ 'index.html': '<h1>x</h1>' })
  await symlink(shared, path.join(app, 'node_modules'))
  const copy = path.join(await fixture({}), 'copy')
  await copyTree(app, copy)
  await writeFile(path.join(copy, 'node_modules/dep/index.js'), 'changed')
  expect(await readFile(path.join(shared, 'dep/index.js'), 'utf8')).toBe('original')
})

test('NORTE: un informe anterior no pasa por el de una siembra que falló', async () => {
  const output = await fixture({ 'recall.json': '{"recall":1}' })
  const result: { recall?: unknown } = {}
  await addRecall(result, output, output, async () => {
    throw new Error('seed crashed')
  })
  expect(result.recall).toEqual({ error: 'seed crashed' })
})

const failure = (...findings: string[]) => ({
  by: 'web',
  reason: 'web',
  environment: null,
  findings,
})

test('un fallo que no se repite no rompe la línea base ni cuenta como cazado', async () => {
  const dir = await fixture(site)
  const out = await fixture({})
  let calls = 0
  const { report } = await seed(dir, {
    out,
    ladder: async () => (calls++ % 2 ? [] : [failure('ERROR 1280px console: radius -2.24')]),
  })
  expect(report).toMatchObject({ baseline: 'pass', caught: 0 })
  expect(report.intermittent).toHaveLength(1 + report.seeded)
})

test('el fallo que se repite cuenta aunque cambien sus números, y se separa del intermitente', async () => {
  const runs = [
    [failure('ERROR radius -2.2436', 'ERROR broken image a.png')],
    [failure('ERROR broken image a.png (×2)')],
  ]
  const { failures } = await confirmedFailures(async () => runs.shift() ?? [])
  expect(failures.map(({ by }: { by: string }) => by)).toEqual(['ERROR broken image a.png'])
  const again = [[failure('ERROR radius -2.24')], [failure('ERROR radius -7.1')]]
  expect((await confirmedFailures(async () => again.shift() ?? [])).failures).toHaveLength(1)
})

test('ni un timeout ni otra imagen rota confirman el primer fallo', async () => {
  const pair = (first: object, second: object) => {
    const runs = [[first], [second]]
    return confirmedFailures(async () => runs.shift() ?? [])
  }
  const assertion = { by: 'test', reason: 'assertion failed', environment: null }
  const timeout = { by: 'test', reason: 'timed out', environment: 'timed out' }
  expect((await pair(assertion, timeout)).failures).toEqual([timeout])
  const runs = [[assertion], [timeout, { ...assertion, by: 'other' }]]
  expect((await confirmedFailures(async () => runs.shift() ?? [])).failures).toEqual([timeout])
  const image = (name: string) => failure(`ERROR 1280px broken image /${name}`)
  for (const [one, two] of [
    ['logo-1.1.png', 'logo-2.2.png'],
    ['a?v=1.1', 'a?v=2.2'],
  ] as const)
    expect((await pair(image(one), image(two))).failures).toEqual([])
})

test('cada intento parte de una copia limpia, con el mismo fallo sembrado', async () => {
  const dir = await fixture(site)
  const { report } = await seed(dir, {
    out: await fixture({}),
    ladder: async (root: string) => {
      const marker = path.join(root, 'marker')
      if (existsSync(marker)) return []
      await writeFile(marker, '')
      return [{ by: 'test', reason: 'no marker', environment: null }]
    },
  })
  expect(report.baseline).toBe('fail')
})
