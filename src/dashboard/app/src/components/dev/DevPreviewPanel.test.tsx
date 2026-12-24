import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Candidate } from '../../../../dev-server-candidate'
import { deliverDrawing, drawResult, previewShot } from './DevPreviewPanel'
import { DrawToolbar } from './DrawToolbar'

test('preview screenshots require the iframe origin, source, PNG prefix and size limit', () => {
  const source = {} as Window
  const origin = 'http://localhost:4242'
  const valid = {
    origin,
    source,
    data: { type: 'orchestos:pick-shot', id: 'pick-1', dataUrl: 'data:image/png;base64,YQ==' },
  } as unknown as MessageEvent
  expect(previewShot(valid, origin, source)).toEqual({ id: 'pick-1', dataUrl: valid.data.dataUrl })
  for (const event of [
    { ...valid, origin: 'http://foreign.test' },
    { ...valid, source: {} },
    { ...valid, data: { ...valid.data, dataUrl: 'data:image/jpeg;base64,YQ==' } },
    {
      ...valid,
      data: { ...valid.data, dataUrl: `data:image/png;base64,${'a'.repeat(4 * 1024 * 1024)}` },
    },
  ])
    expect(previewShot(event as MessageEvent, origin, source)).toBeNull()
})

type Process = {
  id?: string
  pid?: number
  command: string
  requestedCommand?: string
  origin?: string
  code: number | null
  url?: string
  port?: number
}
type Scenario = {
  entries?: Process[]
  command?: string | null
  candidates?: Candidate[]
  /** NORTE.2.2: answers of successive command reads (the project gains a dev script mid-session). */
  commands?: (string | null)[]
  next?: Process[]
  /** List answer from the fourth GET on, without any POST (the agent replaced the server). */
  later?: Process[]
  /** Successive list answers after the POST; the last one repeats. */
  sequence?: Process[][]
  saved?: string
  unavailable?: boolean
  manual?: string
  /** Press the Browser's Start button once it appears (NORTE.2.14: opening the Browser starts nothing). */
  start?: boolean | string
  stop?: boolean
  stoppedEntry?: Process
  rejectStart?: boolean
  /** Seeded localStorage, as left by an earlier page load. */
  storage?: Record<string, string>
  /** Controls pressed by name once the panel settles, re-rendering after each. */
  clicks?: string[]
  /** localStorage written after the clicks, as another tab or a later visit would. */
  restore?: Record<string, string>
  waitFor: string
}

function preview(options: Scenario): {
  url?: string
  text: string
  statusClass: string
  unavailable: string
  address?: string
  toolbar: string
  rows: string[]
  runningDot: boolean
  rowExit: string
  logs: string[]
  separatorClass: string
  lists: number
  posts: unknown[]
  saved: string[]
  controls: { name: string; disabled: boolean }[]
  focused?: string
} {
  // Isolate hook doubles so other component tests retain real React.
  const result = Bun.spawnSync([
    'bun',
    '-e',
    `
    import { mock } from 'bun:test';
    import * as React from 'react';
    const options = ${JSON.stringify(options)};
    let slots = [], effects = [], cleanups = [];
    let cursor = 0, initial = true, dirty = false;
    // The page of each tab keeps its own hook slots, as React would.
    const pages = new Map();
    mock.module('react', () => ({
      ...React,
      useState(value) {
        const index = cursor++;
        const own = slots;
        if (initial) own[index] = typeof value === 'function' ? value() : value;
        return [own[index], (next) => {
          own[index] = typeof next === 'function' ? next(own[index]) : next;
          dirty = true;
        }];
      },
      useRef(value) {
        const index = cursor++;
        if (initial) slots[index] = { current: value };
        return slots[index];
      },
      useEffect(effect) { if (initial) effects.push(effect); },
      useCallback(callback) { return callback; },
      useSyncExternalStore(subscribe, getSnapshot) { return getSnapshot(); },
    }));
    const storage = new Map(Object.entries(options.storage ?? {}));
    globalThis.localStorage = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    };
    const posts = [], saved = [], logs = [];
    let started = false, stopped = false, lists = 0;
    globalThis.fetch = async (path, init = {}) => {
      const url = new URL(path, 'http://localhost');
      if (url.pathname.startsWith('/api/dev-processes') && url.searchParams.get('project') !== 'vis1')
        throw new Error('Missing project scope');
      if (url.pathname === '/api/dev-processes/command') {
        if (options.commands) return Response.json({ command: options.commands.shift() ?? null });
        return Response.json({ command: options.command ?? null, candidates: options.candidates });
      }
      if (url.pathname === '/api/dev-processes') {
        if (init.method === 'POST') {
          posts.push(JSON.parse(init.body));
          if (options.rejectStart) return Response.json({ error: 'Permission denied' }, { status: 400 });
          started = true;
          return new Response('Started');
        }
        lists++;
        if (stopped) return Response.json([options.stoppedEntry ?? { id: 'fixture', command: 'npm run dev', code: 143 }]);
        if (started && options.sequence) return Response.json(options.sequence.length > 1 ? options.sequence.shift() : options.sequence[0]);
        if (options.later && lists > 3) return Response.json(options.later);
        return Response.json((started ? options.next : options.entries) ?? []);
      }
      if (url.pathname === '/api/dev-processes/fixture/stop' && init.method === 'POST') {
        posts.push(url.pathname);
        stopped = true;
        return Response.json({ portFree: true });
      }
      if (url.pathname.endsWith('/preview-proxy') && options.unavailable)
        return new Response(null, { status: 502, headers: { 'x-orchestos-preview-unavailable': '1' } });
      if (init.method === 'PUT') {
        saved.push(JSON.parse(init.body).url);
        return Response.json({});
      }
      return Response.json({ url: options.saved ?? null });
    };
    const { DevPreviewPanel } = await import(${JSON.stringify(`${import.meta.dir}/DevPreviewPanel.tsx`)});
    let nodes = [];
    let clicked = false;
    let focused;
    // Object refs get a focusable stand-in so focus moves can be asserted without a DOM.
    function attachRefs() {
      for (const node of nodes) {
        const ref = node.props.ref;
        if (!ref || typeof ref !== 'object' || (ref.current !== null && !ref.current?.standIn)) continue;
        const name = node.props['data-dev-browser-address'] ? 'address' : node.props['aria-label'];
        ref.current = { standIn: true, focus() { focused = name; }, contains: () => false,
          querySelector: () => null, querySelectorAll: () => [] };
      }
    }
    function render() {
      cursor = 0;
      dirty = false;
      nodes = [];
      const tree = DevPreviewPanel({ projectId: 'vis1', pollIntervalMs: 25, targets: [], activeTargetId: null, onServerLogs(server) { logs.push(server.id); } });
      function visit(node) {
        React.Children.forEach(node, (child) => {
          if (React.isValidElement(child)) {
            if (child.type?.name === 'PreviewPage') {
              const tree = renderPage(child);
              // Hidden tabs keep running, but the user neither reads nor presses them.
              if (child.props.active) visit(tree);
              return;
            }
            nodes.push(child);
            visit(child.props.children);
          }
        });
      }
      visit(tree);
      initial = false;
    }
    function renderPage(element) {
      const outer = { slots, cursor, initial };
      const known = pages.get(element.key);
      const page = known ?? { slots: [] };
      pages.set(element.key, page);
      slots = page.slots;
      cursor = 0;
      initial = !known;
      const tree = element.type(element.props);
      ({ slots, cursor, initial } = outer);
      return tree;
    }
    function text(node) {
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(text).join('');
      return React.isValidElement(node) ? text(node.props.children) : '';
    }
    function controlName(node) {
      return node.props['aria-label'] ??
        (node.props.onClick && typeof node.props.children === 'string' ? node.props.children : undefined);
    }
    function control(name) {
      return nodes.find((node) => controlName(node) === name);
    }
    function serverRows() {
      return nodes.filter((node) => 'data-server-row' in node.props);
    }
    function snapshot() {
      const address = nodes.find((node) => 'data-dev-browser-address' in node.props)?.props.value;
      return {
        // Effects run once here, so the proxy never resolves: an open frame counts as showing its address.
        url: nodes.some((node) => node.type === 'iframe') ? address : undefined,
        text: text(nodes.find((node) => node.type === 'footer')),
        statusClass: nodes.find((node) => node.props.id === 'dev-preview-server-status')?.props.className ?? '',
        unavailable: text(nodes.find((node) => node.props.role === 'status')),
        address,
        toolbar: text(nodes.find((node) => node.props.role === 'toolbar')),
        rows: serverRows().map(text),
        runningDot: nodes.some((node) => node.props.className?.includes('bg-app-success')),
        rowExit: text(nodes.find((node) => node.props.className === 'shrink-0 text-app-error')),
        separatorClass: nodes.find((node) => node.type === 'span' && text(node).endsWith(' · '))?.props.className ?? '',
        lists,
        controls: nodes.filter(controlName).map((node) => ({
          name: controlName(node), disabled: !!node.props.disabled,
        })),
        posts, saved, focused, logs,
      };
    }
    try {
      render();
      for (const effect of effects) cleanups.push(effect());
      const deadline = Date.now() + 5000;
      while (true) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (dirty) render();
        const action = !clicked && (options.start ? control(typeof options.start === 'string' ? options.start : 'Start server') : options.stop && control('Stop server'));
        if (action && !action.props.disabled) {
          clicked = true;
          action.props.onClick();
          action.props.onClick();
          continue;
        }
        const state = snapshot();
        if (state.url === options.waitFor || state.text.includes(options.waitFor) || control(options.waitFor)) break;
        if (Date.now() >= deadline) throw new Error('Preview did not settle: ' + JSON.stringify(state));
      }
      if (options.manual) {
        const beforeManual = lists;
        nodes.find((node) => node.type === 'input').props.onChange({ target: { value: options.manual } });
        render();
        nodes.find((node) => node.type === 'input').props.onKeyDown({ key: 'Enter' });
        render();
        if (options.later) {
          while (lists <= Math.max(3, beforeManual)) {
            await new Promise((resolve) => setTimeout(resolve, 5));
            if (Date.now() >= deadline) throw new Error('No poll after manual navigation');
          }
          await new Promise((resolve) => setTimeout(resolve, 5));
          if (dirty) render();
        }
      }
      for (const name of options.clicks ?? []) {
        attachRefs();
        const target = control(name) ?? serverRows().find((row) => text(row).startsWith(name));
        if (!target) throw new Error('No control: ' + name);
        target.props.onClick();
        render();
      }
      if (options.restore) {
        for (const [key, value] of Object.entries(options.restore)) storage.set(key, value);
        render();
      }
      console.log(JSON.stringify(snapshot()));
    } finally {
      for (const cleanup of cleanups) cleanup?.();
    }
  `,
  ])
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  expect(result.exitCode).toBe(0)
  return JSON.parse(result.stdout.toString())
}

test('NORTE.2.2: Preview starts the dev server once the empty project gains a dev script', () => {
  const result = preview({
    start: true,
    commands: [null, 'npm run dev'],
    next: [{ command: 'npm run dev', code: null, url: 'http://localhost:5173/' }],
    waitFor: 'http://localhost:5173/',
  })
  expect(result.posts).toEqual([{ command: 'npm run dev', origin: 'preview' }])
  expect(result.url).toBe('http://localhost:5173/')
})

test('Preview reuses a live process URL without POST and saves it for the agent', () => {
  const result = preview({
    entries: [{ command: 'npm run dev', code: null, url: 'http://localhost:5173/' }],
    waitFor: 'http://localhost:5173/',
  })
  expect(result.url).toBe('http://localhost:5173/')
  expect(result.posts).toEqual([])
  expect(result.saved).toEqual(['http://localhost:5173/'])
})

test('Preview starts with preview origin and replaces a stale saved URL', () => {
  const result = preview({
    start: true,
    command: 'npm install && npm run dev',
    saved: 'http://localhost:9999/',
    next: [{ command: 'npm install && npm run dev', code: null, url: 'http://localhost:5173/' }],
    waitFor: 'http://localhost:5173/',
  })
  expect(result.url).toBe('http://localhost:5173/')
  expect(result.posts).toEqual([{ command: 'npm install && npm run dev', origin: 'preview' }])
  expect(result.text).not.toContain('Starting')
})

test('Preview reports a process exit before a URL', () => {
  const result = preview({
    start: true,
    command: 'npm run dev',
    next: [{ command: 'npm run dev', code: 1 }],
    waitFor: 'Dev server exited (1)',
  })
  expect(result.text).toContain('Dev server exited (1) · npm run dev')
  expect(result.statusClass).toContain('text-app-error')
  expect(result.controls).toContainEqual({ name: 'Start server', disabled: false })
  expect(result.controls).toContainEqual({
    name: 'Open server terminal: Dev server exited (1) · npm run dev',
    disabled: false,
  })
  expect(result.url).toBeUndefined()
})

test('NORTE.2.13: Preview adopts the agent server after the agent replaced its own', () => {
  const result = preview({
    start: true,
    command: 'npm install && npm run dev',
    sequence: [
      [{ command: 'npm install && npm run dev', origin: 'preview', code: 143 }],
      [
        { command: 'npm install && npm run dev', origin: 'preview', code: 143 },
        { command: 'npm run dev', origin: 'agent', code: null, url: 'http://localhost:5173/' },
      ],
    ],
    waitFor: 'http://localhost:5173/',
  })
  expect(result.url).toBe('http://localhost:5173/')
})

test('NORTE.2.14: opening the Browser offers Start with the detected command and starts nothing', () => {
  const result = preview({
    command: 'npm install && npm run dev',
    waitFor: 'npm install && npm run dev',
  })
  expect(result.posts).toEqual([])
  expect(result.text).not.toContain('Starting')
})

test('NORTE.2.14 qa: the Browser follows the agent when it replaces a server already shown', () => {
  const result = preview({
    entries: [{ command: 'npm run dev', code: null, url: 'http://localhost:5173/' }],
    later: [
      { command: 'node server.mjs', origin: 'agent', code: null, url: 'http://localhost:5174/' },
    ],
    waitFor: 'http://localhost:5174/',
  })
  expect(result.url).toBe('http://localhost:5174/')
})

test('Preview without a command offers the project terminal', () => {
  const result = preview({ candidates: [], waitFor: 'Open terminal' })
  expect(result.controls).toContainEqual({ name: 'Open terminal', disabled: false })
  expect(result.toolbar).not.toContain('Servers')
  expect(result.rows).toEqual([])
  expect(result.posts).toEqual([])
})

const serverCandidates: Candidate[] = [
  { id: 'script:dev', label: 'dev', command: 'npm run dev', source: 'script' },
  {
    id: 'sub:replica-propia',
    label: 'replica-propia',
    command: "cd 'replica-propia' && npx --yes http-server . -p 5173 -c-1",
    source: 'static',
  },
]

test('USO.106: empty Browser lists servers before recents in one toolbar', () => {
  const result = preview({
    candidates: serverCandidates,
    storage: { 'orchestos-browser:vis1': JSON.stringify({ sites: ['http://shop.test'] }) },
    waitFor: 'Start replica-propia',
  })
  expect(result.rows).toEqual(serverCandidates.map(({ label }) => label))
  expect(result.toolbar).toBe(`Servers${result.rows.join('')}shop.test`)
  expect(result.posts).toEqual([])
})

test('USO.106: Play replaces the current server and opens the selected candidate URL', () => {
  const command = serverCandidates[1]!.command
  const result = preview({
    candidates: serverCandidates,
    entries: [
      {
        id: 'fixture',
        command: 'npm run dev',
        code: null,
        port: 5173,
        url: 'http://localhost:5173/',
      },
    ],
    start: 'Start replica-propia',
    next: [{ id: 'fixture', command, code: null, url: 'http://localhost:5174/' }],
    waitFor: 'http://localhost:5174/',
  })
  expect(result.posts).toEqual([{ command, origin: 'preview' }])
  expect(result.url).toBe('http://localhost:5174/')
})

test('USO.106: the running candidate shows its actual port and Stop, and its row opens the page', () => {
  const candidate = serverCandidates[1]!
  const result = preview({
    candidates: serverCandidates,
    entries: [
      {
        id: 'fixture',
        requestedCommand: candidate.command,
        command: candidate.command.replace('5173', '5174'),
        code: null,
        port: 5174,
        url: 'http://localhost:5174/',
      },
    ],
    waitFor: 'Stop replica-propia',
  })
  expect(result.runningDot).toBe(true)
  expect(result.rows[1]).toBe(`${candidate.label}:5174`)
  expect(result.controls).toContainEqual({ name: 'Stop replica-propia', disabled: false })
  expect(result.url).toBeUndefined()

  const opened = preview({
    candidates: serverCandidates,
    entries: [
      {
        id: 'fixture',
        command: candidate.command,
        code: null,
        port: 5173,
        url: 'http://localhost:5173/',
      },
    ],
    waitFor: 'Stop replica-propia',
    clicks: ['replica-propia'],
  })
  expect(opened.url).toBe('http://localhost:5173/')
  expect(opened.posts).toEqual([])
})

test('USO.106: the exited candidate row opens its log', () => {
  const result = preview({
    candidates: serverCandidates,
    entries: [{ id: 'fixture', command: 'npm run dev', code: 1 }],
    waitFor: 'Start dev',
    clicks: ['dev'],
  })
  expect(result.rowExit).toBe('Exited (1)')
  expect(result.logs).toEqual(['fixture'])
  expect(result.posts).toEqual([])
})

test('a manually entered URL wins while a dev process is starting', () => {
  const result = preview({
    start: true,
    command: 'npm run dev',
    waitFor: 'Starting',
    manual: 'http://localhost:4000/',
    later: [{ command: 'npm run dev', code: null, url: 'http://localhost:5173/' }],
  })
  expect(result.url).toBe('http://localhost:4000/')
  // The server gets its own tab behind it.
  expect(result.controls.filter(({ name }) => name === 'Close tab')).toHaveLength(2)
  expect(result.text).toContain('Running')
  expect(result.lists).toBeGreaterThan(3)
})

test('a live server without a URL reports Starting and offers Stop for that process only', () => {
  const result = preview({
    command: 'npm run dev',
    entries: [{ command: 'npm run dev', code: null }],
    waitFor: 'Starting',
  })
  expect(result.controls).toContainEqual({ name: 'Stop server', disabled: false })
  expect(result.text).toContain('Starting · npm run dev')
  expect(result.statusClass).not.toContain('text-app-error')
  expect(result.controls).toContainEqual({
    name: 'Open server terminal: Starting · npm run dev',
    disabled: false,
  })
  expect(result.controls.some(({ name }) => name === 'Start server')).toBe(false)
  expect(result.posts).toEqual([])
})

test('an external URL offers Start without a managed process', () => {
  const result = preview({
    command: 'npm run dev',
    saved: 'https://example.test/',
    waitFor: 'Start server',
  })
  expect(result.controls).toContainEqual({ name: 'Start server', disabled: false })
  expect(result.controls.some(({ name }) => name === 'Stop server')).toBe(false)
  expect(result.posts).toEqual([])
})

test('an unavailable preview offers Retry and starts a configured stopped server once', () => {
  const address = 'https://example.test/shop?q=1#cart'
  const saved = { 'orchestos-preview-url:vis1': address }
  const unavailable = preview({
    unavailable: true,
    storage: saved,
    waitFor: 'Retry',
  })
  expect(unavailable.unavailable).toBe('Unavailable')
  expect(unavailable.address).toBe(address)
  expect(unavailable.controls).toContainEqual({ name: 'Retry', disabled: false })
  expect(unavailable.controls.some(({ name }) => name === 'Start')).toBe(false)

  const starting = preview({
    unavailable: true,
    storage: saved,
    command: 'npm run dev',
    start: 'Start',
    waitFor: 'Starting',
  })
  expect(starting.address).toBe(address)
  expect(starting.controls).toContainEqual({ name: 'Start', disabled: true })
  expect(starting.controls).toContainEqual({ name: 'Retry', disabled: true })
  expect(starting.posts).toEqual([{ command: 'npm run dev', origin: 'preview' }])

  const running = preview({
    unavailable: true,
    storage: saved,
    command: 'npm run dev',
    start: 'Start',
    next: [{ command: 'npm run dev', code: null, url: 'http://localhost:5173/' }],
    waitFor: 'Running',
  })
  expect(running.address).toBe(address)
  expect(running.saved).toEqual([])
  expect(running.controls.some(({ name }) => name === 'Start')).toBe(false)
})

test('the footer identifies the running port while the Browser points at another site', () => {
  const result = preview({
    entries: [{ command: 'npm run dev', code: null, url: 'http://localhost:5173/', port: 5173 }],
    waitFor: 'http://localhost:5173/',
    manual: 'https://example.test/',
  })
  expect(result.text).toContain('Running · :5173')
  expect(result.controls).toContainEqual({ name: 'Stop server', disabled: false })
  expect(result.posts).toEqual([])
})

test('Stop targets the managed process and preserves the page URL', () => {
  const entry = { id: 'fixture', command: 'npm run dev', code: null, url: 'http://localhost:5173/' }
  const result = preview({
    command: 'npm install && npm run dev',
    entries: [entry],
    stop: true,
    waitFor: 'Stopped · npm install && npm run dev',
  })
  expect(result.posts).toEqual(['/api/dev-processes/fixture/stop'])
  expect(result.url).toBe(entry.url)
  expect(result.text).toContain('Stopped · npm install && npm run dev')
  expect(result.statusClass).not.toContain('text-app-error')
  expect(result.controls).toContainEqual({
    name: 'Open server terminal: Stopped · npm install && npm run dev',
    disabled: false,
  })
  expect(result.controls).toContainEqual({ name: 'Start server', disabled: false })
})

test('Stop remains neutral when the agent replaced the displayed PID before Stop', () => {
  const result = preview({
    command: 'npm run dev',
    entries: [{ id: 'fixture', pid: 100, command: 'npm run dev', code: null }],
    stoppedEntry: { id: 'fixture', pid: 200, command: 'npm run dev', code: 143 },
    stop: true,
    waitFor: 'Start server',
  })
  expect(result.posts).toEqual(['/api/dev-processes/fixture/stop'])
  expect(result.text).toContain('Stopped · npm run dev')
  expect(result.statusClass).not.toContain('text-app-error')
})

test('the footer preserves separator spacing without repeating its accessible description', () => {
  const result = preview({
    entries: [{ command: 'bun server.ts', code: null, url: 'http://localhost:5173/' }],
    waitFor: 'Running',
  })
  expect(result.separatorClass.split(' ')).toContain('whitespace-pre')
  expect(result.controls).toContainEqual({
    name: 'Open server terminal: Running · bun server.ts',
    disabled: false,
  })
})

test('a rejected Start shows the reason and allows retry', () => {
  const result = preview({
    start: true,
    rejectStart: true,
    command: 'npm run dev',
    waitFor: 'Permission denied',
  })
  expect(result.posts).toHaveLength(1)
  expect(result.text).toContain('Permission denied · npm run dev')
  expect(result.statusClass).toContain('text-app-error')
  expect(result.controls).toContainEqual({ name: 'Start server', disabled: false })
})

const recents = (sites: string[], app: object = {}) => ({
  'orchestos-browser:': JSON.stringify(app),
  'orchestos-browser:vis1': JSON.stringify({ sites }),
})

test('VIS.6.3: the empty canvas lists recent sites with a remove action per row', () => {
  const result = preview({
    storage: recents(['http://shop.test', 'http://blog.test']),
    waitFor: 'Remove shop.test',
  })
  expect(result.controls).toContainEqual({ name: 'Remove blog.test', disabled: false })
  // Only the canvas list carries the name; the footer toggle waits for an open page.
  expect(result.controls.filter(({ name }) => name === 'Recent sites')).toHaveLength(1)
  expect(result.posts).toEqual([])
})

test('VIS.6.3: Recent sites off hides the list and the footer toggle', () => {
  const result = preview({
    storage: recents(['http://shop.test'], { recentSites: false }),
    waitFor: 'Open terminal',
  })
  expect(result.controls.some(({ name }) => name.startsWith('Remove '))).toBe(false)
  expect(result.controls.some(({ name }) => name === 'Recent sites')).toBe(false)
  const open = preview({
    storage: recents(['http://shop.test'], { recentSites: false }),
    entries: [{ command: 'npm run dev', code: null, url: 'http://localhost:5173/' }],
    waitFor: 'http://localhost:5173/',
  })
  expect(open.url).toBe('http://localhost:5173/')
  expect(open.controls.some(({ name }) => name === 'Recent sites')).toBe(false)
})

test('VIS.6.3: removing the last recent from ◷ closes the menu and focuses the address', () => {
  const result = preview({
    storage: recents(['http://shop.test']),
    entries: [{ command: 'npm run dev', code: null, url: 'http://localhost:5173/' }],
    waitFor: 'Recent sites',
    clicks: ['Recent sites', 'Remove shop.test'],
    // A site recorded later brings ◷ back closed, not with a stale menu open.
    restore: recents(['http://blog.test']),
  })
  expect(result.focused).toBe('address')
  expect(result.controls.filter(({ name }) => name === 'Recent sites')).toHaveLength(1)
})

test('VIS.6.3: with a page open the recents move under the footer toggle', () => {
  const result = preview({
    storage: recents(['http://shop.test']),
    entries: [{ command: 'npm run dev', code: null, url: 'http://localhost:5173/' }],
    waitFor: 'Recent sites',
  })
  expect(result.url).toBe('http://localhost:5173/')
  expect(result.controls.some(({ name }) => name === 'Remove shop.test')).toBe(false)
})

test('VIS.6.3: Keep page holds the open page when another server appears and offers it', () => {
  const result = preview({
    storage: { 'orchestos-browser:vis1': JSON.stringify({ onLaunch: 'keep' }) },
    entries: [{ command: 'npm run dev', code: null, url: 'http://localhost:5173/' }],
    later: [
      { command: 'node server.mjs', origin: 'agent', code: null, url: 'http://localhost:5174/' },
    ],
    waitFor: 'Open server',
  })
  expect(result.url).toBe('http://localhost:5173/')
  expect(result.posts).toEqual([])
})

test('VIS.6.3: Open server stays hidden inside the server origin and in Follow server', () => {
  const server = [{ command: 'npm run dev', code: null, url: 'http://localhost:5173/' }]
  const inside = preview({
    storage: { 'orchestos-browser:vis1': JSON.stringify({ onLaunch: 'keep' }) },
    entries: server,
    waitFor: 'http://localhost:5173/',
    manual: 'http://localhost:5173/about',
  })
  expect(inside.url).toBe('http://localhost:5173/about')
  expect(inside.controls.some(({ name }) => name === 'Open server')).toBe(false)
  const follow = preview({
    entries: server,
    waitFor: 'http://localhost:5173/',
    manual: 'http://localhost:4000/',
  })
  expect(follow.url).toBe('http://localhost:4000/')
  expect(follow.controls.some(({ name }) => name === 'Open server')).toBe(false)
  const away = preview({
    storage: { 'orchestos-browser:vis1': JSON.stringify({ onLaunch: 'keep' }) },
    entries: server,
    waitFor: 'http://localhost:5173/',
    manual: 'http://localhost:4000/',
  })
  expect(away.controls).toContainEqual({ name: 'Open server', disabled: false })
})

const drawMessage = {
  type: 'orchestos:draw-result',
  requestId: 'draw-1',
  url: 'http://127.0.0.1:6000/shop?q=1',
  snapshot: { html: '<html></html>', width: 800, height: 600, scale: 1, scroll: { x: 0, y: 0 } },
  marks: [{ tool: 'pen', color: '#ff3b30', elements: [] }],
}

test('USO.112: a drawing result of the wrong shape is ignored', () => {
  expect(drawResult(drawMessage)?.requestId).toBe('draw-1')
  for (const data of [
    null,
    { ...drawMessage, url: 'nope' },
    { ...drawMessage, snapshot: { ...drawMessage.snapshot, width: '800' } },
    { ...drawMessage, marks: [{ tool: 'pen', color: '#ff3b30', elements: [{}] }] },
    { ...drawMessage, marks: [{ tool: 'pen', color: '#000000', elements: [] }] },
    { ...drawMessage, marks: [{ tool: 'eraser', color: '#ff3b30', elements: [] }] },
  ])
    expect(drawResult(data)).toBeNull()
})

test('USO.112: the block carries the real address and goes out without a failed image', async () => {
  const result = drawResult(drawMessage)
  if (!result) throw new Error('invalid fixture')
  const posted: string[] = []
  const sent = await deliverDrawing(result, 'http://localhost:5173/', 'Fix', async (page) => {
    posted.push(page.url)
    return new Blob(['png'])
  })
  expect(posted).toEqual([drawMessage.url])
  expect(sent.images.map((file) => file.name)).toEqual(['drawing.png'])
  expect(sent.block).toContain('**URL:** http://localhost:5173/shop?q=1')
  const failed = await deliverDrawing(result, 'http://localhost:5173/', 'Fix', async () => {
    throw new Error('502')
  })
  expect(failed.images).toEqual([])
  expect(failed.block).toContain('**Feedback:** Fix')
  expect(failed.block).not.toContain('drawing.png')
})

test('USO.112: the drawing bar names its tools and colours and marks the chosen ones', () => {
  const none = () => {}
  const markup = renderToStaticMarkup(
    <DrawToolbar
      tool="arrow"
      color="#0d99ff"
      count={0}
      canUndo={false}
      busy={false}
      note=""
      menu={null}
      addToChat={null}
      onTool={none}
      onColor={none}
      onUndo={none}
      onClear={none}
      onNote={none}
    />,
  )
  for (const name of ['Pen', 'Arrow', 'Rectangle', 'Ellipse', 'Text', 'Eraser', 'red', 'yellow'])
    expect(markup).toContain(`aria-label="${name}"`)
  expect(markup).toContain('aria-label="Arrow" aria-pressed="true"')
  expect(markup).toContain('aria-label="blue" aria-pressed="true"')
  expect(markup).toContain('aria-label="What to change"')
})

test('USO.113: a server that starts opens its own tab and leaves the shown page alone', () => {
  const saved = JSON.stringify({ tabs: [{ id: 'a', url: 'https://example.test/' }], active: 'a' })
  const result = preview({
    start: true,
    command: 'npm run dev',
    storage: { 'orchestos-preview-tabs:vis1': saved },
    next: [{ command: 'npm run dev', code: null, url: 'http://localhost:5173/' }],
    waitFor: 'http://localhost:5173/',
  })
  expect(result.url).toBe('http://localhost:5173/')
  expect(result.controls.filter(({ name }) => name === 'Close tab')).toHaveLength(2)
})

test('USO.113: a server that moves changes its own tab while another one is shown', () => {
  const saved = JSON.stringify({
    tabs: [
      { id: 'a', url: 'https://example.test/' },
      { id: 'b', url: 'http://localhost:5173/about' },
    ],
    active: 'a',
  })
  const result = preview({
    storage: { 'orchestos-preview-tabs:vis1': saved },
    entries: [{ command: 'npm run dev', code: null, url: 'http://localhost:5173/' }],
    later: [{ command: 'npm run dev', code: null, url: 'http://localhost:5174/' }],
    waitFor: 'Running',
  })
  expect(result.url).toBe('https://example.test/')
  expect(result.saved).not.toContain('https://example.test/')
})
