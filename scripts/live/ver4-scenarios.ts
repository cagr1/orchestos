/** VER.4.1: escenarios sobre un navegador real y HTML propio. `bun scripts/live/ver4-scenarios.ts` */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { launchBrowser } from '../../src/browser/launch.ts'
import {
  isScenarioShot,
  runScenarios,
  type Scenario,
  type ScenarioResult,
  type Step,
} from '../../src/verify/scenarios.ts'
import { serveStatic } from '../../src/verify/web.ts'

const html = (body: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body>${body}</body>`
const menu = (script: string) =>
  html(`<style>#nav{display:none}#nav.open{display:block;position:fixed;inset:0;background:#fff}</style>
<button id="b">Menu</button><nav id="nav"><a href="/other.html">Our dishes</a></nav><script>${script}</script>`)

const PAGES: Record<string, string> = {
  'index.html': html('<h1>Home page</h1><a href="/other.html">About us</a>'),
  'other.html': html('<h1>The other page</h1>'),
  'menu.html': menu("b.onclick=()=>nav.classList.add('open')"),
  'menu-broken.html': menu(''),
  'tabs.html':
    html(`<div role="tablist"><button role="tab" onclick="p.textContent='Lunch list'">Lunch</button>
<button role="tab" onclick="p.textContent='Dinner list'">Dinner</button></div><p id="p">Pick one</p>`),
  'blank.html': html('<a href="/other.html" target="_blank">Open tab</a>'),
  'scroll.html':
    html(`<div style="height:4000px">Top of the page</div><div id="s" style="height:200px"></div>
<script>new IntersectionObserver(([e])=>{if(e.isIntersecting)s.textContent='Revealed below'}).observe(s)</script>`),
  'loader.html':
    html(`<div id="l" style="position:fixed;inset:0;background:#000"></div><button onclick="o.hidden=false">Show</button>
<p id="o" hidden>Loaded content</p><script>setTimeout(()=>l.remove(),3000)</script>`),
  'late.html': html(
    `<button onclick="setTimeout(()=>location.href='/slow.html',600)">Enter</button>`,
  ),
  'slow.html': html(
    `<p id="w" style="visibility:hidden">Dinner is served</p><script>setTimeout(()=>w.style.visibility='visible',7000)</script>`,
  ),
  'noop.html': html('<button>Subscribe</button>'),
  'dishes.html': html('<ul><li>Dish one</li><li>Dish two</li></ul>'),
  'form.html': html(
    '<form method="post" action="https://example.invalid/send"><label>Email <input name="e"></label><button>Send</button></form>',
  ),
  'api.html': html(
    `<button onclick="fetch('/api/menu').then(r=>r.json()).then(()=>{o.hidden=false})">Load</button><p id="o" hidden>Our menu</p>`,
  ),
  'covered.html': html(
    `<button onclick="o.hidden=false">Buy</button><p id="o" hidden>Bought it</p><div style="position:absolute;inset:0;z-index:9"></div>`,
  ),
  'already.html': html('<p>Thanks for visiting</p><button>Go</button>'),
}

const goto = (path: string): Step => ({ action: 'goto', path })
const click = (text: string): Step => ({ action: 'click', text })
const see = (text: string): Step => ({ action: 'expect', text })
const make = (title: string, steps: Step[], width?: 390): Scenario => ({
  title,
  quote: 'live gate',
  width,
  steps,
})

type Case = [ScenarioResult['status'], Scenario]
const healthy: Case[] = [
  ['pass', make('mobile menu', [goto('/menu.html'), click('Menu'), see('Our dishes')], 390)],
  [
    'pass',
    make('tabs', [
      goto('/tabs.html'),
      { action: 'click', role: 'tab', name: 'Dinner' },
      see('Dinner list'),
      click('Lunch'),
      see('Lunch list'),
    ]),
  ],
  [
    'pass',
    make('link', [click('About us'), see('The other page'), { action: 'expect', url: '/other' }]),
  ],
  ['pass', make('new tab', [goto('/blank.html'), click('Open tab'), see('The other page')])],
  ['pass', make('scroll', [goto('/scroll.html'), see('Revealed below')])],
  ['pass', make('loader', [goto('/loader.html'), click('Show'), see('Loaded content')])],
  ['pass', make('late navigation', [goto('/late.html'), click('Enter'), see('Dinner is served')])],
]
const seeded: Case[] = [
  [
    'fail',
    make('menu does not open', [goto('/menu-broken.html'), click('Menu'), see('Our dishes')], 390),
  ],
  ['fail', make('dead button', [goto('/noop.html'), click('Subscribe'), see('Subscribed')])],
  [
    'fail',
    make('fewer dishes', [goto('/dishes.html'), { action: 'expect', count: 3, text: 'Dish' }]),
  ],
  [
    'unverified',
    make('external form', [
      goto('/form.html'),
      { action: 'fill', label: 'Email', value: 'a@b.co' },
      click('Send'),
      see('Message sent'),
    ]),
  ],
  ['unverified', make('needs a server', [goto('/api.html'), click('Load'), see('Our menu')])],
  ['unverified', make('covered button', [goto('/covered.html'), click('Buy'), see('Bought it')])],
  ['unverified', make('already visible', [goto('/already.html'), click('Go'), see('Thanks')])],
]

const dir = mkdtempSync(join(tmpdir(), 'ver4-scenarios-'))
for (const [name, content] of Object.entries(PAGES)) writeFileSync(join(dir, name), content)
const server = serveStatic(dir)
const { browser, channel } = await launchBrowser()
let wrong = 0
try {
  const on = {
    newPage: (viewport: { width: number; height: number }) =>
      browser.newPage({ viewport, serviceWorkers: 'block' }),
    close: () => browser.close(),
  }
  const check = async (cases: Case[], label: string) => {
    const run = async ([expected, scenario]: Case, index: number) => {
      const [result] = await runScenarios(server.url, on, [scenario], {
        outDir: join(dir, `out-${index}`),
      })
      const shot = result?.shot
      const ok =
        result?.status === expected &&
        (expected !== 'fail' || (!!shot && existsSync(shot) && isScenarioShot(basename(shot))))
      if (!ok) wrong++
      console.log(
        `${ok ? 'ok ' : 'BAD'} ${label} ${scenario.title}: ${result?.status} (${result?.detail})`,
      )
    }
    for (let start = 0; start < cases.length; start += 4)
      await Promise.all(cases.slice(start, start + 4).map((entry, i) => run(entry, start + i)))
  }
  console.log(`browser: ${channel}`)
  for (let round = 1; round <= 5; round++) await check(healthy, `round ${round}`)
  await check(seeded, 'seeded')
} finally {
  await browser.close()
  server.stop()
  rmSync(dir, { recursive: true, force: true })
}
console.log(`${wrong} mismatches`)
process.exit(wrong ? 1 : 0)
