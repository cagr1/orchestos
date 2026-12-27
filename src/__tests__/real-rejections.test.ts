// Banco de rechazos reales (CUPO.1.9). `[mal]` = hoy falla (`test.failing`); `[ok]` = hoy pasa.
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DEFAULT_CONFIG, type RoleAssignment } from '../config/schema.ts'
import { getRun } from '../db/runs.ts'
import { db } from '../db/sqlite.ts'
import { _resetCatalog } from '../router/model-catalog.ts'
import rejections from '../run/__fixtures__/real-rejections.json'
import { runGraph } from '../run/graph-runner.ts'
import { git } from '../run/sandbox.ts'
import { loadTasks, saveTasks } from '../tasks/loader.ts'
import type { Task } from '../tasks/schema.ts'

setDefaultTimeout(15_000)

const previous = { home: process.env.ORCHESTOS_HOME, key: process.env.OPENROUTER_API_KEY }
const original = { spawn: Bun.spawn, which: Bun.which, sleep: Bun.sleep, fetch: globalThis.fetch }
const roots: string[] = []
const home = mkdtempSync(join(tmpdir(), 'rejections-home-'))
mkdirSync(join(home, '.orchestos', 'cache'), { recursive: true })
writeFileSync(
  join(home, '.orchestos', 'cache', 'models.json'),
  JSON.stringify({
    schemaVersion: 2,
    fetchedAt: Date.now(),
    models: {
      'openai/gpt-6-luna': { contextLength: 400000, priceIn: 2, priceOut: 10 },
      'anthropic/claude-haiku-4-5': { contextLength: 200000, priceIn: 1, priceOut: 5 },
    },
  }),
)
beforeAll(() => {
  process.env.ORCHESTOS_HOME = home
  process.env.OPENROUTER_API_KEY = 'test-key'
  _resetCatalog()
})
afterEach(() => {
  Bun.spawn = original.spawn
  Bun.which = original.which
  Bun.sleep = original.sleep
  globalThis.fetch = original.fetch
})
afterAll(() => {
  db.run("DELETE FROM runs WHERE task_id LIKE 'rejection-%'")
  if (previous.home === undefined) delete process.env.ORCHESTOS_HOME
  else process.env.ORCHESTOS_HOME = previous.home
  if (previous.key === undefined) delete process.env.OPENROUTER_API_KEY
  else process.env.OPENROUTER_API_KEY = previous.key
  _resetCatalog()
  for (const root of [...roots, home]) rmSync(root, { recursive: true, force: true })
})

// -- registro por causa -------------------------------------------------------

const covered = new Set<string>()
function scenario(cause: string, today: 'ok' | 'mal', name: string, fn: () => Promise<void>) {
  covered.add(cause)
  const rows = rejections.filter((row) => row.cause === cause).length
  const register = today === 'ok' ? test : test.failing
  register(`[${today}] [${cause}] ${rows} filas — ${name}`, fn)
}

// -- montaje ------------------------------------------------------------------

interface AgentTurn {
  cwd: string
  attempt: number
  /** Lo que se le escribió al CLI; se conoce al terminar de escribirlo. */
  prompt: Promise<string>
  args: string[]
  /** `retry_reason` que el motor guardó antes de este intento. */
  feedback: string
}
interface Setup {
  task?: Partial<Task>
  /** Archivos confirmados en el repo antes de correr. */
  files?: Record<string, string>
  agent: (turn: AgentTurn) => string | undefined | { fail: string }
  /** Sin juez, la revisión es por API y aprueba citando `out.txt`. */
  judge?: (turn: { prompt: string; call: number }) => string
  reviewerCli?: boolean
  reviewerMissing?: boolean
  /** Capturas que "toma" la sonda web simulada. */
  shots?: string[]
}

// El motor resuelve la ruta real del binario: el CLI simulado tiene que existir en disco.
const bin = join(home, 'bin')
for (const name of ['codex', 'claude']) write(bin, name, '')

function write(root: string, path: string, content: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}

function commit(root: string, message: string) {
  expect(git(['add', '-A'], root).exitCode).toBe(0)
  expect(
    git(['-c', 'user.name=Test', '-c', 'user.email=test@invalid', 'commit', '-m', message], root)
      .exitCode,
  ).toBe(0)
}

const verdict = (
  pass: boolean,
  criteria: Array<{
    text: string
    pass: boolean
    reason?: string
    unverified?: boolean
    file?: string
    excerpt?: string
  }>,
) =>
  JSON.stringify({
    verdict: pass ? 'pass' : 'fail',
    reason: pass ? 'ok' : 'revisa los criterios',
    criteria: criteria.map(({ file = 'out.txt', excerpt = 'ready', ...rest }) => ({
      ...rest,
      evidence: { file, excerpt },
    })),
  })
const approve = () => verdict(true, [{ text: 'The output is useful', pass: true }])
const writesReady = ({ cwd }: AgentTurn) => {
  write(cwd, 'out.txt', 'ready')
  return undefined
}

let sequence = 0
async function run(setup: Setup) {
  const id = `rejection-${++sequence}`
  db.run('DELETE FROM runs WHERE task_id = ?', [id])
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'rejections-repo-')))
  roots.push(root)
  const task: Task = {
    id,
    description: 'Fix the implementation',
    executor: 'openrouter',
    engine: 'codex',
    executor_model: 'openai/gpt-6-luna',
    input: [],
    output: ['out.txt'],
    acceptance_criteria: ['The output is useful'],
    depends_on: [],
    status: 'pending',
    retry_count: 0,
    ...setup.task,
  }
  for (const args of [
    ['init', '-b', 'main'],
    ['config', 'user.name', 'Test'],
    ['config', 'user.email', 'test@invalid'],
  ])
    expect(git(args, root).exitCode).toBe(0)
  write(root, '.gitignore', '.orchestos/\n')
  for (const [path, content] of Object.entries(setup.files ?? {})) write(root, path, content)
  saveTasks(root, { version: 1, project: 'test', tasks: [task] })
  commit(root, 'fixture')

  const agentCalls: AgentTurn[] = []
  const judgePrompts: string[] = []
  const judge = setup.judge ?? approve
  const answer = (prompt: string) => {
    // El mismo CLI redacta antes los escenarios web; esa llamada no es un juicio.
    if (prompt.includes('You write acceptance')) return '[]'
    judgePrompts.push(prompt)
    return judge({ prompt, call: judgePrompts.length })
  }
  const reply = (events: object[], stderr = '', code = 0, input?: (text: string) => void) => {
    let typed = ''
    return {
      pid: undefined,
      stdin: {
        write(text: string) {
          typed += text
        },
        end() {
          input?.(typed)
        },
      },
      stdout: new Blob([events.map((event) => `${JSON.stringify(event)}\n`).join('')]).stream(),
      stderr: new Blob([stderr]).stream(),
      exited: Promise.resolve(code),
      exitCode: code,
      kill() {},
    }
  }

  Bun.which = ((name: string) => {
    if (name === 'claude' && setup.reviewerMissing) return null
    return name === 'codex' || name === 'claude' ? join(bin, name) : original.which(name)
  }) as typeof Bun.which
  // Sin binario, el motor espera un minuto a que reaparezca.
  if (setup.reviewerMissing) Bun.sleep = (() => Promise.resolve()) as typeof Bun.sleep
  Bun.spawn = ((args: string[], opts: any) => {
    // La sonda web es un proceso aparte: se simula solo lo que deja en disco.
    if (args.some((arg) => arg.endsWith('verify-web.ts'))) {
      const out = String(args[args.indexOf('--out') + 1])
      for (const shot of setup.shots ?? []) write(out, shot, 'png')
      return reply([])
    }
    const cli = /(^|\/)(codex|claude)$/.exec(String(args[0]))?.[2]
    if (!cli) return original.spawn(args, opts)
    // El prompt llega por stdin: entero como Blob, o escrito después del spawn.
    let release: (text: string) => void = () => {}
    const typed: Promise<string> =
      opts.stdin instanceof Blob
        ? opts.stdin.text()
        : new Promise<string>((resolve) => {
            release = resolve
            if (opts.stdin !== 'pipe') resolve('')
          })
    const prompt = typed.then((text) => `${args.join('\n')}\n${text}`)
    if (cli === 'claude') {
      const stdout = new ReadableStream({
        async start(controller) {
          const result = answer(await prompt)
          const event = {
            type: 'result',
            session_id: 'judge-session',
            num_turns: 1,
            result,
            total_cost_usd: 0.001,
            usage: { input_tokens: 2, output_tokens: 2 },
          }
          const said = {
            type: 'assistant',
            message: { id: 'judge', content: [{ type: 'text', text: result }] },
          }
          const lines = [said, event].map((entry) => `${JSON.stringify(entry)}\n`).join('')
          controller.enqueue(new TextEncoder().encode(lines))
          controller.close()
        },
      })
      return { ...reply([], '', 0, (text: string) => release(text)), stdout }
    }
    const turn: AgentTurn = {
      cwd: opts.cwd,
      attempt: agentCalls.length + 1,
      args,
      prompt,
      feedback: loadTasks(root).tasks[0]?.retry_reason ?? '',
    }
    agentCalls.push(turn)
    const said = setup.agent(turn)
    const stdin = (text: string) => release(text)
    if (typeof said === 'object') return reply([], said.fail, 1, stdin)
    return reply(
      [
        { type: 'thread.started', thread_id: 'session-61' },
        ...(said ? [{ type: 'item.completed', item: { type: 'agent_message', text: said } }] : []),
        { type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } },
      ],
      '',
      0,
      stdin,
    )
  }) as unknown as typeof Bun.spawn
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: unknown }> }
    const prompt = body.messages.map(({ content }) => String(content)).join('\n')
    return Response.json({
      choices: [{ message: { content: answer(prompt) } }],
      usage: { prompt_tokens: 2, completion_tokens: 2 },
    })
  }) as unknown as typeof fetch

  const reviewer: RoleAssignment = setup.reviewerCli
    ? { agent: 'claude', model: 'anthropic/claude-haiku-4-5' }
    : { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' }
  await runGraph({
    projectRoot: root,
    contextText: '',
    sandboxMode: 'worktree',
    orcheConfig: {
      ...DEFAULT_CONFIG,
      roles: { executor: { agent: 'codex', model: task.executor_model! }, reviewer },
    },
  })
  const stored = loadTasks(root).tasks[0]!
  return {
    root,
    stored,
    agentCalls,
    judgePrompts,
    lastRun: stored.run_id ? getRun(stored.run_id) : null,
  }
}

// -- juez sin prueba ----------------------------------------------------------

scenario(
  'juez-sin-prueba',
  'ok',
  'el juez recibe la salida de los checks y el informe',
  async () => {
    const { judgePrompts } = await run({
      task: { checks: [{ cmd: 'grep SALIDA log.txt' }] },
      files: { 'log.txt': 'SALIDA-DEL-CHECK\n' },
      agent: (turn) => {
        writesReady(turn)
        return 'INFORME-DEL-AGENTE: npm run test terminó con código 0'
      },
    })
    expect(judgePrompts).toHaveLength(1)
    expect(judgePrompts[0]).toContain('SALIDA-DEL-CHECK')
    expect(judgePrompts[0]).toContain('INFORME-DEL-AGENTE')
  },
)

// -- el juez aprueba y el código rechaza --------------------------------------

scenario(
  'juez-aprueba-codigo-rechaza',
  'ok',
  'pass con cita de un archivo no escrito termina done',
  async () => {
    const { stored, judgePrompts } = await run({
      files: { 'index.html': '<title>Base</title>' },
      agent: writesReady,
      judge: () =>
        verdict(true, [
          { text: 'The output is useful', pass: true, file: 'index.html', excerpt: '<title>' },
        ]),
    })
    expect(judgePrompts.length).toBeGreaterThan(0)
    expect(stored.status).toBe('done')
  },
)

const visual = (text: string) => ({ kind: 'visual' as const, text })
const page = {
  files: { 'index.html': '<title>Base</title>' },
  reviewerCli: true,
}
/** La ruta absoluta que el motor le dio al juez. */
const shotIn = (prompt: string, name: string) =>
  new RegExp(`/[^\\s"\\\\]*${name.replace('.', '\\.')}`).exec(prompt)?.[0] ?? 'sin-captura'

scenario(
  'juez-aprueba-codigo-rechaza',
  'ok',
  'pass con captura por nombre relativo termina done',
  async () => {
    const { stored, judgePrompts } = await run({
      ...page,
      task: { output: ['faq.html'], acceptance_criteria: [visual('Se ve bien')] },
      shots: ['faq.png'],
      agent: ({ cwd }) => {
        write(cwd, 'faq.html', '<title>FAQ</title>')
        return undefined
      },
      judge: () =>
        verdict(true, [{ text: 'Se ve bien', pass: true, file: 'faq.png', excerpt: 'correcta' }]),
    })
    expect(judgePrompts[0]).toContain('faq.png')
    expect(stored.status).toBe('done')
  },
)

// -- trabajo malo: el motivo vuelve entero ------------------------------------

scenario(
  'trabajo-malo-juicio',
  'ok',
  'el motivo de cada criterio fallido llega al siguiente intento',
  async () => {
    const reasons = [
      'MOTIVO-A: no describe el flujo de ficha, cantidad y carrito',
      'MOTIVO-B: faltan las cinco capturas requeridas',
    ]
    const { agentCalls, stored } = await run({
      task: { acceptance_criteria: ['A', 'B'] },
      agent: writesReady,
      judge: ({ call }) =>
        call === 1
          ? verdict(false, [
              { text: 'A', pass: false, reason: reasons[0] },
              { text: 'B', pass: false, reason: reasons[1] },
            ])
          : verdict(true, [
              { text: 'A', pass: true },
              { text: 'B', pass: true },
            ]),
    })
    expect(agentCalls).toHaveLength(2)
    expect(stored.status).toBe('done')
    for (const reason of reasons) expect(await agentCalls[1]?.prompt).toContain(reason)
  },
)

scenario(
  'trabajo-malo-visual',
  'ok',
  'el motivo del criterio visual llega al siguiente intento',
  async () => {
    const reason = 'MOTIVO-VISUAL: el recorte deja una mancha alrededor del barista'
    const { agentCalls, stored } = await run({
      ...page,
      task: { output: ['faq.html'], acceptance_criteria: [visual('Recorte limpio')] },
      shots: ['faq.png'],
      agent: ({ cwd, attempt }) => {
        write(cwd, 'faq.html', `<title>${attempt}</title>`)
        return undefined
      },
      judge: ({ call, prompt }) =>
        verdict(call > 1, [
          {
            text: 'Recorte limpio',
            pass: call > 1,
            reason,
            file: shotIn(prompt, 'faq.png'),
            excerpt: 'visto',
          },
        ]),
    })
    expect(agentCalls).toHaveLength(2)
    expect(stored.status).toBe('done')
    expect(await agentCalls[1]?.prompt).toContain(reason)
  },
)

// -- vuelve al agente, con lo que necesita ------------------------------------

scenario(
  'check-real',
  'ok',
  'vuelve a la misma sesión con el final completo de la salida',
  async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `error-${i + 1}: tipo incorrecto`)
    const { agentCalls, stored } = await run({
      task: { checks: [{ cmd: 'sh check.sh' }] },
      files: {
        'check.sh': `grep -qx ready out.txt && exit 0\nprintf '%s\\n' ${lines.map((line) => `'${line}'`).join(' ')}\nexit 1\n`,
      },
      agent: ({ cwd, attempt }) => {
        write(cwd, 'out.txt', attempt === 1 ? 'unfinished' : 'ready')
        return undefined
      },
    })
    expect(agentCalls).toHaveLength(2)
    expect(stored.status).toBe('done')
    expect(agentCalls[1]?.args).toContain('resume')
    expect(agentCalls[1]?.args).toContain('session-61')
    expect(await agentCalls[1]?.prompt).toContain(lines.join('\n'))
  },
)

scenario('falta-archivo', 'mal', 'vuelve a la misma sesión con los que faltan', async () => {
  const { agentCalls } = await run({
    task: { output: ['src/pages/Home.tsx'] },
    agent: ({ cwd, attempt }) => {
      if (attempt > 1) write(cwd, 'src/pages/Home.tsx', 'ready')
      return undefined
    },
    judge: () =>
      verdict(true, [{ text: 'The output is useful', pass: true, file: 'src/pages/Home.tsx' }]),
  })
  expect(agentCalls.length).toBeGreaterThan(1)
  expect(agentCalls[1]?.args).toContain('session-61')
  expect(agentCalls[1]?.feedback).toContain('src/pages/Home.tsx')
})

// -- choque de ramas ----------------------------------------------------------

scenario('choque-de-ramas', 'mal', 'no gasta intento', async () => {
  let root = ''
  const result = await run({
    agent: ({ cwd, attempt }) => {
      if (attempt === 1) {
        root = dirname(
          git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd).stdout.trim(),
        )
        write(root, 'out.txt', 'otro trabajo')
        commit(root, 'main avanza')
      }
      write(cwd, 'out.txt', 'ready')
      // El agente da el choque por resuelto.
      if (attempt > 1) git(['add', 'out.txt'], cwd)
      return undefined
    },
  })
  expect(result.agentCalls.length).toBeGreaterThan(1)
  expect(result.stored.status).toBe('done')
  expect(result.stored.retry_count).toBe(0)
})

// -- el fallo no es del agente ------------------------------------------------

const notTheAgents = (result: Awaited<ReturnType<typeof run>>) => {
  expect(result.agentCalls).toHaveLength(1)
  expect(result.stored.retry_count).toBe(0)
}

scenario('entorno-no-arranca', 'ok', 'el CLI no reconoce el modelo', async () => {
  notTheAgents(
    await run({
      agent: () => ({ fail: 'Error: Model not found: openai/gpt-6-luna' }),
    }),
  )
})

scenario('entorno-no-arranca', 'ok', 'el CLI del revisor no está instalado', async () => {
  const result = await run({ agent: writesReady, reviewerCli: true, reviewerMissing: true })
  expect(result.stored.status).toBe('paused')
  notTheAgents(result)
})

scenario('entorno-no-arranca', 'ok', '.orchestos ignorado por el proyecto', async () => {
  const result = await run({ files: { '.gitignore': '.orchestos/\n' }, agent: writesReady })
  expect(result.stored.status).toBe('done')
  notTheAgents(result)
})

// Fila 12-18 02:23: `posix_spawn 'git'` ENOENT tras 33 min; no se sabe reproducir, así que no cuenta como resuelta.
covered.add('git-desaparece')
test.todo('[mal] [git-desaparece] 1 fila — sin reproducir', () => {})

scenario('criterio-imposible', 'ok', 'cmp contra un archivo de fuera del proyecto', async () => {
  const outside = join(home, 'ref.txt')
  writeFileSync(outside, 'ready')
  notTheAgents(
    await run({
      task: {
        acceptance_criteria: [
          { kind: 'command', text: 'igual a la referencia', cmd: `cmp out.txt ${outside}` },
        ],
      },
      agent: writesReady,
    }),
  )
})

scenario('juez-ilegible', 'ok', 'una frase antes del veredicto se lee', async () => {
  const result = await run({
    agent: writesReady,
    judge: () => `Revisaré los ingredientes.\n${approve()}`,
  })
  expect(result.stored.status).toBe('done')
  notTheAgents(result)
})

scenario('juez-ilegible', 'ok', 'sin veredicto no vuelve al agente', async () => {
  notTheAgents(await run({ agent: writesReady, judge: () => 'I will open the images now.' }))
})

scenario(
  'captura-equivocada',
  'ok',
  'una captura que no deja comprobarlo no rechaza el trabajo',
  async () => {
    const result = await run({
      ...page,
      task: { output: ['faq.html'], acceptance_criteria: [visual('La FAQ se ve bien')] },
      shots: ['faq-1280-01.png'],
      agent: ({ cwd, attempt }) => {
        write(cwd, 'faq.html', `<title>${attempt}</title>`)
        return undefined
      },
      judge: ({ prompt }) =>
        verdict(false, [
          {
            text: 'La FAQ se ve bien',
            pass: false,
            unverified: true,
            reason: 'every screenshot shows only the black loader, not the FAQ page',
            file: shotIn(prompt, 'faq-1280-01.png'),
            excerpt: 'loader negro',
          },
        ]),
    })
    expect(result.judgePrompts[0]).toContain('faq-1280-01.png')
    notTheAgents(result)
  },
)

// -- formato y salida de build: avisan, no rechazan ---------------------------

scenario('formato', 'ok', 'una línea enorme termina done con aviso', async () => {
  const long = `body{${'color:red;'.repeat(500)}}`
  const result = await run({
    task: { output: ['css/styles.css'] },
    agent: ({ cwd }) => {
      write(cwd, 'css/styles.css', long)
      return undefined
    },
    judge: () =>
      verdict(true, [
        { text: 'The output is useful', pass: true, file: 'css/styles.css', excerpt: 'color:red' },
      ]),
  })
  expect(result.stored.status).toBe('done')
  expect(result.lastRun?.integrity_json).toContain('minified-line')
})

scenario('salida-de-build', 'ok', 'escribir en dist/ no rechaza el trabajo', async () => {
  const result = await run({
    agent: (turn) => {
      writesReady(turn)
      write(turn.cwd, 'dist/index.html', '<title>build</title>')
      return undefined
    },
  })
  expect(result.stored.status).toBe('done')
  notTheAgents(result)
})

// -- el juez devuelve el trabajo una sola vez (fuera del recuento de filas) ----

const alwaysRejects = () =>
  verdict(false, [
    { text: 'The output is useful', pass: false, reason: 'MOTIVO: falta el resumen' },
  ])

test('un juez que rechaza siempre: dos intentos, done con la nota', async () => {
  const result = await run({ agent: writesReady, judge: alwaysRejects })
  expect(result.agentCalls).toHaveLength(2)
  expect(result.stored.status).toBe('done')
  expect(result.stored.review_returned).toBeUndefined()
  expect(result.lastRun?.qa_verdict).toBe('fail')
  expect(result.lastRun?.qa_reason).toBe('revisa los criterios')
  expect(result.lastRun?.qa_criteria_json).toContain('MOTIVO: falta el resumen')
})

test('un check en rojo rechaza aunque la vuelta del juez esté gastada', async () => {
  const result = await run({
    task: { checks: [{ cmd: 'grep -qv roto out.txt' }] },
    agent: ({ cwd, attempt }) => {
      write(cwd, 'out.txt', attempt === 2 ? 'roto' : 'ready')
      return undefined
    },
    judge: alwaysRejects,
  })
  expect(result.agentCalls).toHaveLength(3)
  expect(result.stored.status).toBe('done')
  expect(result.stored.retry_count).toBe(2)
})

test('tras la vuelta el agente no cambia nada: done con la nota', async () => {
  const result = await run({
    agent: (turn) => {
      if (turn.attempt === 1) writesReady(turn)
      return undefined
    },
    judge: alwaysRejects,
  })
  expect(result.agentCalls).toHaveLength(2)
  expect(result.stored.status).toBe('done')
  expect(result.lastRun?.qa_verdict).toBe('fail')
})

test('cada fila real tiene escenario', () => {
  expect(rejections).toHaveLength(60)
  expect([...new Set(rejections.map((row) => row.cause))].filter((c) => !covered.has(c))).toEqual(
    [],
  )
})
