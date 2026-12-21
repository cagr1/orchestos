import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PreviewSession } from './preview.ts'
import { PreviewSite } from './preview-site.ts'

const site = `<!doctype html><title>Worktree</title><style>
body { margin: 0; }
header { height: 200px; }
.pin-spacer { height: 2400px; }
#scene { height: 100px; position: sticky; top: 0; }
.spin { animation: spin .77s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
</style><header></header><div class="pin-spacer"><section id="scene">Scene</section></div>`

test.skipIf(process.env.ORCHESTOS_PREVIEW_LIVE !== '1')(
  'NORTE.2.16 opens the task worktree, captures a pinned scene, bounds evaluation and closes Preview',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'preview-live-'))
    const root = join(dir, 'task')
    const preview = join(dir, 'preview')
    mkdirSync(root)
    mkdirSync(preview)
    writeFileSync(join(root, 'index.html'), site)
    writeFileSync(join(root, '.env'), 'fixture')
    writeFileSync(join(preview, 'url'), 'http://127.0.0.1:1/')
    const session = new PreviewSession(preview, undefined, { root, task: true })
    try {
      const opened = await session.call('preview_navigate', { url: '/menu', width: 390 })
      const [response] = opened.content
      if (opened.isError || response?.type !== 'text')
        throw new Error(response?.type === 'text' ? response.text : 'Preview did not return a URL')
      const url = new URL(JSON.parse(response.text).url)
      expect(url).toMatchObject({ hostname: '127.0.0.1', pathname: '/menu' })
      expect(url.port).not.toBe('1')
      expect((await fetch(new URL('/.env', url))).status).toBe(404)
      const evaluate = (expression: string) => session.call('preview_evaluate', { expression })
      expect((await evaluate('[document.title, innerWidth, innerHeight]')).content).toEqual([
        { type: 'text', text: '["Worktree",390,844]' },
      ])
      const scroll = await session.call('preview_scroll', {
        selector: '#scene',
        progress: [0, 0.5, 1],
      })
      expect(scroll.isError).toBe(false)
      expect(scroll.content.filter((part) => part.type === 'image')).toHaveLength(3)
      const actual = scroll.content.flatMap((part) =>
        part.type === 'text' ? [JSON.parse(part.text).progress as number] : [],
      )
      expect(actual).toHaveLength(3)
      for (const [index, expected] of [0, 0.5, 1].entries())
        expect(actual[index]).toBeCloseTo(expected, 2)

      await evaluate("document.querySelector('#scene').className = 'spin'")
      const start = Date.now()
      const unsettled = await session.call('preview_scroll', {
        selector: '#scene',
        progress: [0.5],
      })
      expect(unsettled.isError).toBe(false)
      expect(unsettled.content[0]).toMatchObject({
        text: expect.stringContaining('Scroll did not settle within 3 seconds'),
      })
      expect(Date.now() - start).toBeLessThan(5_000)
      const large = await evaluate("'a'.repeat(10000)")
      expect(large.content[0]).toMatchObject({ text: expect.stringMatching(/^"a{7999}$/) })
      const blocked = await evaluate('while (true) {}')
      expect(blocked).toMatchObject({
        isError: true,
        content: [{ type: 'text', text: 'Preview timed out after 10 seconds' }],
      })
      await session.close()
      await expect(fetch(url)).rejects.toThrow()
    } finally {
      await session.close()
      rmSync(dir, { recursive: true, force: true })
    }
  },
  35_000,
)

test.skipIf(process.env.ORCHESTOS_PREVIEW_LIVE !== '1')(
  'NORTE.2.16 reaches every point when smooth scroll starts late',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'preview-smooth-'))
    writeFileSync(
      join(root, 'index.html'),
      `<!doctype html><style>body{margin:0;height:6000px}</style><script>
let target = 0, start = 0
addEventListener('wheel', (event) => {
  event.preventDefault()
  target = Math.max(0, Math.min(document.documentElement.scrollHeight - innerHeight, target + event.deltaY))
  start = performance.now() + 350
}, { passive: false })
const tick = () => {
  if (performance.now() > start) {
    const left = target - scrollY
    if (Math.abs(left) > 1) scrollTo(0, scrollY + left * 0.12 + Math.sign(left))
  }
  requestAnimationFrame(tick)
}
tick()
</script>`,
    )
    const session = new PreviewSession(join(root, '.preview'), undefined, { root, task: true })
    try {
      await session.call('preview_navigate', {})
      const scroll = await session.call('preview_scroll', { progress: [0.25, 0.5, 1] })
      const actual = scroll.content.flatMap((part) =>
        part.type === 'text' ? [JSON.parse(part.text)] : [],
      )
      expect(actual).toHaveLength(3)
      for (const [index, expected] of [0.25, 0.5, 1].entries()) {
        expect(actual[index].progress).toBeCloseTo(expected, 2)
        expect(actual[index].warning).toBeUndefined()
      }
    } finally {
      await session.close()
      rmSync(root, { recursive: true, force: true })
    }
  },
  30_000,
)

test('NORTE.2.16 builds once per session and rebuilds after a source edit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'preview-build-'))
  const site = new PreviewSite(root, true)
  const { signal } = new AbortController()
  try {
    mkdirSync(join(root, 'node_modules'))
    writeFileSync(join(root, 'bun.lock'), '')
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ scripts: { build: 'bun build.ts' } }),
    )
    writeFileSync(join(root, 'index.html'), '<title>First</title>')
    writeFileSync(
      join(root, 'build.ts'),
      `
      import { appendFileSync, mkdirSync } from 'node:fs'
      mkdirSync('dist', { recursive: true })
      appendFileSync('dist/count.txt', '1')
      await Bun.write('dist/index.html', Bun.file('index.html'))
    `,
    )
    const url = await site.url(signal)
    expect(await (await fetch(url)).text()).toBe('<title>First</title>')
    expect(await site.url(signal)).toBe(url)
    expect(await Bun.file(join(root, 'dist/count.txt')).text()).toBe('1')
    writeFileSync(join(root, 'index.html'), '<title>Second</title>')
    expect(await site.url(signal)).toBe(url)
    expect(await (await fetch(url)).text()).toBe('<title>Second</title>')
    expect(await Bun.file(join(root, 'dist/count.txt')).text()).toBe('11')
  } finally {
    site.close()
    rmSync(root, { recursive: true, force: true })
  }
}, 30_000)
