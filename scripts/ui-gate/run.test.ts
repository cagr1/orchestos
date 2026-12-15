import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { parse as yamlParse, stringify as yamlStringify } from 'yaml'

const { cleanOldUiGateDirs, describeFlowError, formatResult, lintFlowSource, run, writeGateRoles } =
  await import('./lib.mjs')

describe('ui gate pure helpers', () => {
  test('removes only ui-gate directories older than the age limit', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ui-gate-clean-'))
    const oldDir = join(tmp, 'ui-gate-old')
    const recentDir = join(tmp, 'ui-gate-recent')
    const unrelatedDir = join(tmp, 'other-old')
    const now = Date.now()
    try {
      for (const dir of [oldDir, recentDir, unrelatedDir]) mkdirSync(dir)
      utimesSync(oldDir, new Date(now - 25 * 60 * 60 * 1000), new Date(now - 25 * 60 * 60 * 1000))
      utimesSync(
        recentDir,
        new Date(now - 23 * 60 * 60 * 1000),
        new Date(now - 23 * 60 * 60 * 1000),
      )
      utimesSync(
        unrelatedDir,
        new Date(now - 25 * 60 * 60 * 1000),
        new Date(now - 25 * 60 * 60 * 1000),
      )

      expect(cleanOldUiGateDirs(tmp, now, 24 * 60 * 60 * 1000)).toBe(1)
      expect(existsSync(oldDir)).toBe(false)
      expect(existsSync(recentDir)).toBe(true)
      expect(existsSync(unrelatedDir)).toBe(true)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  test('run reports exit code and output of a failing command', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ui-gate-run-'))
    try {
      expect(() => run('git', ['nope'], tmp)).toThrow(/exit 1.*git/s)
      expect(() => run('git', ['--version'], tmp)).not.toThrow()
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  test('describes Playwright locator timeouts in one line', () => {
    const error = new Error(
      "locator.click: Timeout 1000ms exceeded.\nCall log:\n\u001b[2m  - waiting for getByRole('button', { name: 'Nope' })\u001b[22m\n",
    )
    expect(describeFlowError(error)).toBe(
      "locator.click: Timeout 1000ms exceeded. [waiting for getByRole('button', { name: 'Nope' })]",
    )
  })

  test('uses the first nonempty line without a call log and accepts non-Error values', () => {
    expect(describeFlowError(new Error('boom\nsecond'))).toBe('boom')
    expect(describeFlowError('plain')).toBe('plain')
  })

  test('rejects flows that navigate through window.state', () => {
    expect(lintFlowSource('await page.click("button"); window.state.mode = "dev"')).toBe(
      'navega por window',
    )
  })

  test('accepts a flow that only uses visible controls', () => {
    expect(lintFlowSource("await page.getByRole('button', { name: 'Dev' }).click()")).toBeNull()
  })

  test('rejects a step whose condition is the literal true, single and multiline', () => {
    const message = 'step con condición literal true (usar note o una aserción real)'
    expect(lintFlowSource("await step('x', true, 'ok')")).toBe(message)
    expect(lintFlowSource(['await step(`x`, ', 'true, detail)'].join(''))).toBe(message)
    expect(lintFlowSource("await step(\n    'x',\n    true,\n    'ok',\n  )")).toBe(message)
  })

  test('accepts steps with a computed condition', () => {
    expect(lintFlowSource("await step('x', ok === true, 'ok')")).toBeNull()
    expect(lintFlowSource("await step('x', await visible(card), 'ok')")).toBeNull()
  })

  test('formats a passing result exactly', () => {
    expect(
      formatResult({
        flujo: 'smoke',
        pass: true,
        steps: [
          { nombre: 'home', ok: true, detalle: 'loaded' },
          { nombre: 'dev', ok: true, detalle: 'visible' },
        ],
        errores: [],
        capturas: [],
      }),
    ).toBe('PASS smoke 2/2')
  })

  test('formats a failing result exactly', () => {
    expect(
      formatResult({
        flujo: 'smoke',
        pass: false,
        steps: [{ nombre: 'dev', ok: false, detalle: 'not visible' }],
        errores: [],
        capturas: [],
      }),
    ).toBe('FAIL smoke: dev: not visible')
  })

  test('formats a flow error with its waiting locator', () => {
    expect(
      formatResult({
        flujo: 'smoke',
        pass: false,
        steps: [],
        errores: [
          "locator.click: Timeout 1000ms exceeded. [waiting for getByRole('button', { name: 'Nope' })]",
        ],
        capturas: [],
      }),
    ).toContain('[waiting for getByRole(')
  })

  test('writes four gate roles when the project has no config', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'ui-gate-roles-'))
    try {
      writeGateRoles(projectRoot)
      const config = yamlParse(readFileSync(join(projectRoot, 'orchestos.config.yaml'), 'utf8'))
      expect(Object.keys(config.roles)).toEqual([
        'orchestrator',
        'executor',
        'reviewer',
        'auxiliary',
      ])
      for (const role of Object.values(config.roles)) {
        expect(role).toEqual({ agent: 'codex', model: 'gpt-6-luna', effort: 'medium' })
      }
    } finally {
      rmSync(projectRoot, { recursive: true, force: true })
    }
  })

  test('preserves other keys in an existing project config', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'ui-gate-roles-'))
    try {
      const configPath = join(projectRoot, 'orchestos.config.yaml')
      writeFileSync(configPath, yamlStringify({ name: 'existing', apiMode: 'multi-agent' }))
      writeGateRoles(projectRoot)
      const config = yamlParse(readFileSync(configPath, 'utf8'))
      expect(config.name).toBe('existing')
      expect(config.apiMode).toBe('multi-agent')
      expect(Object.keys(config.roles)).toEqual([
        'orchestrator',
        'executor',
        'reviewer',
        'auxiliary',
      ])
    } finally {
      rmSync(projectRoot, { recursive: true, force: true })
    }
  })
})

const source = readFileSync(new URL('./run.mjs', import.meta.url), 'utf8')
const runFlowSource = source.slice(
  source.indexOf('async function runFlow('),
  source.indexOf('async function main('),
)

describe('ui gate orphaned rejections', () => {
  for (const scenario of [
    {
      message: 'page.waitForResponse: Target page, context or browser has been closed',
      primary: true,
      pass: false,
    },
    { message: 'browser has been closed', primary: false, pass: true },
    { message: 'unexpected response failure', primary: false, pass: false },
  ]) {
    test(`preserves evidence for ${scenario.message} (primary=${scenario.primary})`, () => {
      const runDir = mkdtempSync(join(tmpdir(), 'runner-rejection-'))
      try {
        mkdirSync(join(runDir, 'scripts/ui-gate/flows'), { recursive: true })
        writeFileSync(
          join(runDir, 'scripts/ui-gate/flows/orphan.mjs'),
          `
          export default async ({ page, step }) => {
            page.waitForResponse()
            await step('fixture', true)
            ${scenario.primary ? "throw new Error('original locator failure')" : ''}
          }
        `,
        )
        const child = spawnSync(
          'node',
          [
            '--input-type=module',
            '-e',
            `
          import fsp from 'node:fs/promises'
          import path from 'node:path'
          import { pathToFileURL } from 'node:url'
          import { setTimeout as delay } from 'node:timers/promises'
          import { describeFlowError, stripAnsi } from ${JSON.stringify(new URL('./lib.mjs', import.meta.url).href)}
          const runDir = process.cwd()
          const databasePath = ''
          const captureDir = ''
          const statuslineHome = ''
          const dashboardToken = ''
          const pendingCleanups = []
          const preserveCodexHome = async () => {}
          const lintFlowSource = () => null
          let rejectResponse
          const page = {
            on() {},
            async goto() {},
            async screenshot() {},
            waitForResponse() { return new Promise((_, reject) => { rejectResponse = reject }) },
          }
          const chromium = { launch: async () => ({
            newPage: async () => page,
            close: async () => { rejectResponse(new Error(${JSON.stringify(scenario.message)})) },
          }) }
          ${runFlowSource}
          const result = await runFlow('orphan', '', 0)
          await fsp.writeFile(path.join(runDir, 'result.json'), JSON.stringify(result))
        `,
          ],
          {
            cwd: runDir,
            encoding: 'utf8',
            env: { ...process.env, ORCHESTOS_GATE_EVIDENCE_HOME: '' },
          },
        )
        expect(child.stderr).toBe('')
        expect(child.status).toBe(0)
        const result = JSON.parse(readFileSync(join(runDir, 'result.json'), 'utf8'))
        expect(result.pass).toBe(scenario.pass)
        expect(result.errores).toContain(
          `unhandledRejection${scenario.message.includes('has been closed') ? ' (secondary)' : ''}: ${scenario.message}`,
        )
        if (scenario.primary) expect(result.errorDetalle).toBe('original locator failure')
      } finally {
        rmSync(runDir, { recursive: true, force: true })
      }
    })
  }
})

const configuration = source.slice(
  source.indexOf('const flows ='),
  source.indexOf('const cleanedRunDirs ='),
)

test('AUD.26 configures chat-timeout before starting dashboard without shell env', () => {
  const process = { argv: ['node', 'runner', 'chat-timeout'], env: {} }
  runInNewContext(configuration, { process })
  expect(process.env).toEqual({ ORCHESTOS_IDLE_WARN_MS: '3000', ORCHESTOS_IDLE_RECOVER_MS: '9500' })
})
test('AUD.26 rejects chat-timeout mixed with other flows', () => {
  expect(() =>
    runInNewContext(configuration, {
      process: { argv: ['node', 'runner', 'chat-timeout', 'smoke'], env: {} },
    }),
  ).toThrow('chat-timeout runs alone with its fake CLI')
})
test('AUD.26 leaves other flows timeout unchanged', () => {
  const process = { argv: ['node', 'runner', 'smoke'], env: {} }
  runInNewContext(configuration, { process })
  expect(process.env).toEqual({})
})
