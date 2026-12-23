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

test.skipIf(process.env.ORCHESTOS_PREVIEW_LIVE !== '1')(
  'USO.107 a hover menu stays open for the capture and a typed form is submitted',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'preview-interact-'))
    writeFileSync(
      join(root, 'index.html'),
      `<!doctype html><title>Shop</title><style>nav ul{display:none}nav:hover ul{display:block}</style>
<nav><span>Products</span><ul><li>Corn</li></ul></nav>
<form action="/"><input id="q" name="q" value="old"></form><output></output>
<script>document.querySelector('output').textContent = new URLSearchParams(location.search).get('q')</script>`,
    )
    const session = new PreviewSession(join(root, '.preview'), undefined, { root, task: true })
    const read = async (expression: string) =>
      (await session.call('preview_evaluate', { expression })).content[0]
    const menu = "getComputedStyle(document.querySelector('nav ul')).display"
    try {
      await session.call('preview_navigate', {})
      expect(await read(menu)).toEqual({ type: 'text', text: '"none"' })
      expect((await session.call('preview_hover', { text: 'Products' })).isError).toBe(false)
      expect(await read(menu)).toEqual({ type: 'text', text: '"block"' })
      const shot = await session.call('preview_screenshot', {})
      expect(shot.content[0]?.type).toBe('image')
      expect(await read(menu)).toEqual({ type: 'text', text: '"block"' })

      const typed = await session.call('preview_type', { selector: '#q', text: 'corn seed' })
      expect(typed.isError).toBe(false)
      expect(await read("document.querySelector('#q').value")).toMatchObject({
        text: '"corn seed"',
      })
      const sent = await session.call('preview_type', {
        selector: '#q',
        text: 'bean',
        submit: true,
      })
      expect(sent.content[0]).toMatchObject({ text: expect.stringMatching(/\?q=bean$/) })
      expect(await read("document.querySelector('output').textContent")).toMatchObject({
        text: '"bean"',
      })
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

const issuesStyle = `<!doctype html><title>Issues</title><style>
body { margin: 0; background: #eeebd6; color: #1e3a1f; font: 16px/1.4 sans-serif; }
.pale { color: #d8d4bc; }
.wide { width: 460px; }
.dead { pointer-events: none; }
.track { overflow: hidden; } .track p { width: 900px; }
.away { position: absolute; left: -9999px; }
.photo { position: relative; background: #111; height: 60px; }
.over { position: absolute; top: 0; margin: 0; color: #fff; }
.faded { opacity: 0; color: #eeebd6; }
.veil { position: fixed; inset: 0; pointer-events: none; background: #f00; opacity: .5; }
.tall { height: 2000px; }
.cut { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dead span { pointer-events: auto; }
</style>`

test.skipIf(process.env.ORCHESTOS_PREVIEW_LIVE !== '1')(
  'NORTE.2.20 reports measurable faults without images and stays quiet on a clean page',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'preview-issues-'))
    const pages = {
      'index.html': `<p>Readable</p><a href="/index.html">Home</a>
<div class="track"><p>A carousel wider than the screen on purpose, so none of this long line is a fault at all, really</p></div>
<p class="away">Skip link</p><div class="photo"><p class="over">On a photo</p></div><p class="faded">Not yet</p>
<p class="cut">${'A long line shortened with dots on purpose. '.repeat(40)}</p><a class="dead" href="/index.html"><span>Works</span></a>`,
      'bad.html': `<p class="pale">Pale</p><p class="wide">This paragraph is wider than a phone screen so it gets cut off there</p>
<a class="dead" href="/index.html">Menu</a><a href="/missing.html">Gone</a><img src="/nope.jpg">`,
      'layer.html': '<div class="veil"></div><div class="tall">Tall</div>',
    }
    for (const [name, body] of Object.entries(pages))
      writeFileSync(join(root, name), issuesStyle + body)
    const session = new PreviewSession(join(root, '.preview'), undefined, { root, task: true })
    const check = async (input: object) => {
      const result = await session.call('preview_screenshot', input)
      expect(result.isError).toBe(false)
      return {
        images: result.content.filter((part) => part.type === 'image').length,
        issues: result.content.flatMap((part) =>
          part.type === 'text' && part.text.startsWith('{')
            ? [(JSON.parse(part.text).issues as string[]).join('\n')]
            : [],
        ),
      }
    }
    try {
      expect(await check({ url: '/index.html', images: false })).toEqual({
        images: 0,
        issues: ['', ''],
      })
      const [mobile, desktop] = (await check({ url: '/bad.html', images: false })).issues
      for (const issues of [mobile, desktop]) {
        expect(issues).toContain('Hard to read (contrast 1.2:1): p.pale')
        expect(issues).toContain('Cannot be clicked (pointer-events: none): a.dead "Menu"')
        expect(issues).toContain('Broken link: /missing.html')
        expect(issues).toContain('Broken image: /nope.jpg')
      }
      expect(mobile).toContain('Text runs off the screen: p.wide')
      expect(desktop).not.toContain('Text runs off')

      expect((await check({ url: '/layer.html', fullPage: true, widths: [400] })).images).toBe(1)
      const layer = await session.call('preview_evaluate', {
        expression:
          "[document.querySelector('.veil').hasAttribute('data-preview-stretched'), document.querySelector('.veil').style.length, document.querySelector('.veil').offsetHeight === innerHeight]",
      })
      expect(layer.content[0]).toMatchObject({ text: '[false,0,true]' })
    } finally {
      await session.close()
      rmSync(root, { recursive: true, force: true })
    }
  },
  30_000,
)
