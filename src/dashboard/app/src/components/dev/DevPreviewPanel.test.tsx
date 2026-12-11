import { expect, test } from 'bun:test'
import { previewShot } from './DevPreviewPanel'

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

type Process = { command: string; origin?: string; code: number | null; url?: string }
type Scenario = {
  entries?: Process[]
  command?: string | null
  /** NORTE.2.2: answers of successive command reads (the project gains a dev script mid-session). */
  commands?: (string | null)[]
  next?: Process[]
  /** List answer from the fourth GET on, without any POST (the agent replaced the server). */
  later?: Process[]
  /** Successive list answers after the POST; the last one repeats. */
  sequence?: Process[][]
  saved?: string
  manual?: string
  /** Press the Browser's Start button once it appears (NORTE.2.14: opening the Browser starts nothing). */
  start?: boolean
  waitFor: string
}

function preview(options: Scenario): {
  url?: string
  text: string
  posts: unknown[]
  saved: string[]
} {
  // Isolate hook doubles so other component tests retain real React.
  const result = Bun.spawnSync([
    'bun',
    '-e',
    `
    import { mock } from 'bun:test';
    import * as React from 'react';
    const options = ${JSON.stringify(options)};
    const slots = [], effects = [], cleanups = [];
    let cursor = 0, initial = true, dirty = false;
    mock.module('react', () => ({
      ...React,
      useState(value) {
        const index = cursor++;
        if (initial) slots[index] = typeof value === 'function' ? value() : value;
        return [slots[index], (next) => {
          slots[index] = typeof next === 'function' ? next(slots[index]) : next;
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
    }));
    const storage = new Map();
    globalThis.localStorage = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    };
    const posts = [], saved = [];
    let started = false, commandRead = false, lists = 0;
    globalThis.fetch = async (path, init = {}) => {
      const url = new URL(path, 'http://localhost');
      if (url.pathname.startsWith('/api/dev-processes') && url.searchParams.get('project') !== 'vis1')
        throw new Error('Missing project scope');
      if (url.pathname === '/api/dev-processes/command') {
        commandRead = true;
        if (options.commands) return Response.json({ command: options.commands.shift() ?? null });
        return Response.json({ command: options.command ?? null });
      }
      if (url.pathname === '/api/dev-processes') {
        if (init.method === 'POST') {
          posts.push(JSON.parse(init.body));
          started = true;
          return new Response('Started');
        }
        if (started && options.sequence) return Response.json(options.sequence.length > 1 ? options.sequence.shift() : options.sequence[0]);
        if (options.later && ++lists > 3) return Response.json(options.later);
        return Response.json((started ? options.next : options.entries) ?? []);
      }
      if (init.method === 'PUT') {
        saved.push(JSON.parse(init.body).url);
        return Response.json({});
      }
      return Response.json({ url: options.saved ?? null });
    };
    const { DevPreviewPanel } = await import(${JSON.stringify(`${import.meta.dir}/DevPreviewPanel.tsx`)});
    let nodes = [];
    let clicked = false;
    function render() {
      cursor = 0;
      dirty = false;
      nodes = [];
      const tree = DevPreviewPanel({ projectId: 'vis1', targets: [], activeTargetId: null });
      function visit(node) {
        React.Children.forEach(node, (child) => {
          if (React.isValidElement(child)) {
            nodes.push(child);
            visit(child.props.children);
          }
        });
      }
      visit(tree);
      initial = false;
    }
    function text(node) {
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(text).join('');
      return React.isValidElement(node) ? text(node.props.children) : '';
    }
    function snapshot() {
      return {
        url: nodes.find((node) => node.type === 'iframe')?.props.src,
        text: nodes.filter((node) => node.type === 'p' || node.type === 'div').map(text).join(' '),
        posts, saved,
      };
    }
    try {
      render();
      for (const effect of effects) cleanups.push(effect());
      const deadline = Date.now() + 5000;
      while (true) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (dirty) render();
        const start = options.start && !clicked && nodes.find((node) => node.type === 'button' && text(node) === 'Start');
        if (start) {
          clicked = true;
          start.props.onClick();
          continue;
        }
        const state = snapshot();
        if (state.url === options.waitFor || state.text.includes(options.waitFor)) {
          if (options.command !== undefined || commandRead || state.url) break;
        }
        if (Date.now() >= deadline) throw new Error('Preview did not settle: ' + JSON.stringify(state));
      }
      if (options.manual) {
        nodes.find((node) => node.type === 'input').props.onChange({ target: { value: options.manual } });
        render();
        nodes.find((node) => node.type === 'input').props.onKeyDown({ key: 'Enter' });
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
  expect(result.text).toContain('Dev server exited (1)')
  expect(result.text).not.toContain('Run your dev server')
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
  expect(result.text).not.toContain('Run your dev server')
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

test('Preview without a command retains its empty text', () => {
  const result = preview({ waitFor: 'Run your dev server in the terminal and enter its URL above' })
  expect(result.text).toContain('Run your dev server in the terminal and enter its URL above')
  expect(result.posts).toEqual([])
})

test('a manually entered URL wins while a dev process is starting', () => {
  const result = preview({
    start: true,
    command: 'npm run dev',
    waitFor: 'Starting npm run dev…',
    manual: 'http://localhost:4000/',
  })
  expect(result.url).toBe('http://localhost:4000/')
  expect(result.text).not.toContain('Starting')
})
