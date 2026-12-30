import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { handleApiSkillEnabled, handleApiSkillsList } from '../dashboard/handlers/skills.ts'
import {
  buildSkillInstructions,
  listAllSkillCandidates,
  loadInstalledSkill,
  resolveGates,
} from '../skills/catalog.ts'
import {
  getUserSkillsDir,
  listSkillFiles,
  resolveEnabledSkillPath,
  setSkillEnabled,
} from '../skills/registry.ts'
import type { SkillRow } from '../skills/row.ts'

const originalHome = process.env.ORCHESTOS_HOME
let home: string
let root: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'skills-toggle-'))
  root = join(home, 'project')
  mkdirSync(join(root, 'skills', 'pro'), { recursive: true })
  process.env.ORCHESTOS_HOME = home
})
afterEach(() => {
  if (originalHome === undefined) delete process.env.ORCHESTOS_HOME
  else process.env.ORCHESTOS_HOME = originalHome
  rmSync(home, { recursive: true, force: true })
})

function seed(dir: string, id: string, extra: object = {}) {
  mkdirSync(dir, { recursive: true })
  const skill = {
    id,
    version: '1',
    name: id,
    description: 'd',
    instructions: 'i',
    targets: ['claude'],
    ...extra,
  }
  writeFileSync(join(dir, `${id}.yaml`), stringify(skill))
}
const ids = (at = root) => listAllSkillCandidates(at).map((s) => s.id)
const gates = () => resolveGates('authentication', 'review', root).map((g) => g.skill.id)
const rows = async () => (await handleApiSkillsList(root).json()) as SkillRow[]
const toggle = (id: string, enabled: boolean) => {
  const url = new URL(`http://localhost/api/skills/${id}/enabled`)
  const req = new Request(url, { method: 'PUT', body: JSON.stringify({ enabled }) })
  return handleApiSkillEnabled(req, url, root)
}

describe('turning a skill off', () => {
  test('removes a built-in from catalog, gates and prompt instructions', async () => {
    expect(ids()).toContain('security-review')
    expect(gates()).toContain('security-review')
    const task = { skill: 'tdd-enforcer', description: 'x' }
    expect(buildSkillInstructions(task, 'implement', root).text).not.toBe('')
    expect((await toggle('security-review', false)).status).toBe(200)
    expect((await toggle('tdd-enforcer', false)).status).toBe(200)
    expect(ids()).not.toContain('security-review')
    expect(gates()).not.toContain('security-review')
    expect(buildSkillInstructions(task, 'implement', root).text).toBe('')
    await toggle('security-review', true)
    expect(gates()).toContain('security-review')
  })

  test('removes a Pro skill, including its explicit-id fallback', async () => {
    seed(join(root, 'skills', 'pro'), 'pro-gate', {
      activation: { mode: 'automatic', phases: ['review'] },
    })
    expect(gates()).toContain('pro-gate')
    expect((await toggle('pro-gate', false)).status).toBe(200)
    expect(ids()).not.toContain('pro-gate')
    expect(gates()).not.toContain('pro-gate')
    expect(() => resolveEnabledSkillPath('pro-gate', root)).toThrow('disabled')
    await toggle('code-review', false)
    expect(() => resolveEnabledSkillPath('code-review', root)).toThrow('disabled')
  })

  test('keeps a legacy state file and stays isolated per project', () => {
    seed(getUserSkillsDir(), 'library-on')
    seed(getUserSkillsDir(), 'library-off')
    const before = listSkillFiles(root)
    mkdirSync(join(root, '.orchestos'))
    writeFileSync(join(root, '.orchestos/skills.json'), '{"enabled":["library-on"]}')
    expect(listSkillFiles(root)).toHaveLength(before.length + 1)
    expect(ids()).toContain('library-on')
    expect(ids()).not.toContain('library-off')
    const other = join(home, 'other')
    mkdirSync(other)
    setSkillEnabled('security-review', false, root)
    expect(ids()).toContain('library-on')
    expect(ids()).not.toContain('security-review')
    expect(ids(other)).toContain('security-review')
  })

  test('profile loading ignores activation but honors an explicit off', () => {
    seed(getUserSkillsDir(), 'grilling')
    expect(loadInstalledSkill('grilling', root)?.id).toBe('grilling')
    setSkillEnabled('grilling', false, root)
    expect(loadInstalledSkill('grilling', root)).toBeUndefined()
  })

  test('the API refuses the reviewer method', async () => {
    expect((await toggle('qa-structured', false)).status).toBe(409)
    expect(ids()).toContain('qa-structured')
  })

  test('the list includes Pro skills and says when each one is used', async () => {
    seed(getUserSkillsDir(), 'grilling')
    const find = async (id: string) => (await rows()).find((row) => row.id === id)
    expect(await find('code-review')).toMatchObject({
      origin: 'built-in',
      enabled: true,
      when: { kind: 'matched' },
    })
    expect((await find('security-review'))?.when).toMatchObject({
      kind: 'automatic',
      phases: ['review'],
    })
    expect((await find('qa-structured'))?.when).toEqual({ kind: 'always' })
    expect(await find('grilling')).toMatchObject({ enabled: false, when: { kind: 'matched' } })
    writeFileSync(join(home, '.orchestos', 'profile.json'), '{"codes":false}')
    expect(await find('grilling')).toMatchObject({ enabled: true, when: { kind: 'profile' } })
    await toggle('grilling', false)
    expect((await find('grilling'))?.enabled).toBe(false)
  })

  test('a Pro skill of the project reaches the agent', () => {
    seed(join(root, 'skills', 'pro'), 'local-helper', { instructions: 'LOCAL-HELPER' })
    const task = { skill: 'local-helper', description: 'test' }
    expect(buildSkillInstructions(task, 'implement', root).text).toContain('LOCAL-HELPER')
  })

  test('a file that borrows another id does not take its switch', async () => {
    seed(join(root, 'skills'), 'alias', { id: 'code-review' })
    await toggle('code-review', false)
    expect(() => resolveEnabledSkillPath('code-review', root)).toThrow('disabled')
    expect(listSkillFiles(root)).toContain(join(root, 'skills', 'alias.yaml'))
  })
})
