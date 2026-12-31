import { describe, expect, it } from 'bun:test'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAgenticSystem } from '../run/executors/agentic.ts'
import { singleShotEngine } from '../run/executors/single-shot.ts'
import { buildCliTaskPrompt } from '../run/executors/task-prompt.ts'
import { createRunContext } from '../run/middleware.ts'
import {
  API_INSTRUCTIONS_CAP,
  apiInstructions,
  apiInstructionsBlock,
  listInstructions,
  readDated,
} from './instructions.ts'

function project(files: Record<string, string>, run: (root: string, home: string) => void) {
  const base = mkdtempSync(join(tmpdir(), 'instructions-'))
  const root = join(base, 'project')
  const home = join(base, 'home')
  mkdirSync(root)
  mkdirSync(home)
  try {
    for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content)
    run(root, home)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}

const readers = (root: string, home: string) =>
  Object.fromEntries(listInstructions(root, home).map((file) => [file.name, file.readers]))

describe('who reads what', () => {
  it('gives AGENTS.md to Claude only without a CLAUDE.md', () => {
    project({ 'AGENTS.md': 'rules' }, (root, home) => {
      expect(readers(root, home)).toEqual({
        'AGENTS.md': ['Claude', 'Codex', 'OpenCode', 'API'],
        'CLAUDE.md': [],
      })
    })
    project({ 'AGENTS.md': 'rules', 'CLAUDE.md': 'claude' }, (root, home) => {
      expect(readers(root, home)).toEqual({
        'AGENTS.md': ['Codex', 'OpenCode', 'API'],
        'CLAUDE.md': ['Claude'],
      })
    })
    project({ 'CLAUDE.md': 'claude' }, (root, home) => {
      expect(readers(root, home)['CLAUDE.md']).toEqual(['Claude', 'OpenCode', 'API'])
    })
  })

  it('counts a CLAUDE.md above the project and shows a Codex override', () => {
    project({ 'AGENTS.md': 'rules', 'AGENTS.override.md': 'mine' }, (root, home) => {
      writeFileSync(join(root, '..', 'CLAUDE.md'), 'above')
      expect(readers(root, home)).toEqual({
        'AGENTS.md': ['OpenCode', 'API'],
        'AGENTS.override.md': ['Codex'],
        'CLAUDE.md': [],
      })
    })
  })

  it('an empty AGENTS.md still hides CLAUDE.md from OpenCode', () => {
    project({ 'AGENTS.md': '', 'CLAUDE.md': 'claude' }, (root, home) => {
      expect(readers(root, home)['CLAUDE.md']).toEqual(['Claude', 'API'])
    })
  })

  it('dates the content before reading it, so a write in between is a conflict', () => {
    project({ 'AGENTS.md': 'old' }, (root) => {
      const path = join(root, 'AGENTS.md')
      const before = statSync(path).mtimeMs
      const dated = readDated(path, (file) => {
        const content = readFileSync(file)
        utimesSync(path, new Date(), new Date(before + 5000))
        return content
      })
      expect(dated.mtimeMs).toBe(before)
    })
  })

  it('shows the global file read-only and CONTEXT.md as read by nobody', () => {
    project({ 'CONTEXT.md': 'old' }, (root, home) => {
      mkdirSync(join(home, '.claude'))
      writeFileSync(join(home, '.claude', 'CLAUDE.md'), 'global')
      const files = listInstructions(root, home)
      expect(files.find((file) => file.id === 'claude-global')).toMatchObject({
        editable: false,
        readers: ['Claude', 'OpenCode'],
      })
      expect(files.find((file) => file.id === 'context')?.readers).toEqual([])
    })
  })
})

describe('API executor instructions', () => {
  it('falls back to CLAUDE.md and cuts at the cap with a notice', () => {
    project({ 'CLAUDE.md': 'é'.repeat(API_INSTRUCTIONS_CAP) }, (root) => {
      const found = apiInstructions(root)
      expect(found?.name).toBe('CLAUDE.md')
      expect(found?.truncated).toBe(true)
      expect(found?.text).not.toContain('\uFFFD')
      const log: string[] = []
      expect(apiInstructionsBlock(root, (m) => log.push(m))).toContain('truncated')
      expect(log).toHaveLength(1)
    })
  })

  it('never follows a link out of the project', () => {
    project({}, (root, home) => {
      writeFileSync(join(home, 'secret.md'), 'outside')
      symlinkSync(join(home, 'secret.md'), join(root, 'AGENTS.md'))
      expect(apiInstructions(root)).toBeNull()
      expect(listInstructions(root, home)[0]).toMatchObject({ editable: false, content: '' })
    })
  })

  function apiContext(root: string) {
    const ctx = createRunContext({
      projectRoot: root,
      contextText: 'project summary text',
      task: { id: 't', description: 'd', input: [], output: ['a.txt'] } as never,
      logger: { info() {} } as never,
    })
    ctx.effectiveRoot = root
    ctx.prompt = { system: 'project summary text', userContent: 'do it' }
    return ctx
  }

  async function systemSentBy(root: string): Promise<string> {
    let system = ''
    const ctx = apiContext(root)
    ctx.provider = {
      name: 'fake',
      chat: async (request: { system?: string }) => {
        system = request.system ?? ''
        throw new Error('stop')
      },
    } as never
    await singleShotEngine.run(ctx, { maxTokens: 100, maxIterations: 1 }).catch(() => {})
    return system
  }

  for (const [label, sent] of [
    ['single-shot', (root: string) => systemSentBy(root)],
    ['agentic', async (root: string) => buildAgenticSystem(apiContext(root), [])],
  ] as const) {
    it(`sends the real AGENTS.md and the summary through ${label}`, async () => {
      const base = mkdtempSync(join(tmpdir(), 'instructions-api-'))
      try {
        writeFileSync(join(base, 'AGENTS.md'), 'NEW-RULE')
        writeFileSync(join(base, 'CONTEXT.md'), 'OLD-CONTEXT')
        const system = await sent(base)
        expect(system).toContain('NEW-RULE')
        expect(system).toContain('project summary text')
        expect(system).not.toContain('OLD-CONTEXT')
      } finally {
        rmSync(base, { recursive: true, force: true })
      }
    })
  }

  it('does not repeat the file to a CLI, which reads it itself', () => {
    project({ 'AGENTS.md': 'NEW-RULE' }, (root) => {
      const ctx = createRunContext({
        projectRoot: root,
        contextText: 'summary',
        task: { output: ['a.txt'] } as never,
      } as never)
      ctx.prompt = { system: '', userContent: 'do it' }
      expect(buildCliTaskPrompt(ctx)).not.toContain('NEW-RULE')
    })
  })
})
