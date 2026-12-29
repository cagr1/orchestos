import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { StackProfile } from '../generators/agents-md.ts'
import { readConventions } from './conventions.ts'
import { detectLanguages } from './languages.ts'
import { readManifest } from './manifest.ts'

export async function buildProfile(root: string): Promise<StackProfile> {
  const manifest = readManifest(root)
  const languages = await detectLanguages(root)
  const conventions = await readConventions(root)
  const commands: string[] = []
  try {
    // Bun 1.4.0 on Windows exits with code 0 while awaiting Bun.file() on a missing file.
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    const scripts = pkg.scripts ?? {}
    const interesting = [
      'dev',
      'build',
      'start',
      'test',
      'lint',
      'format',
      'migrate',
      'seed',
      'typecheck',
      'check',
      'test:coverage',
    ]
    const pm =
      pkg.packageManager?.startsWith('bun') ||
      ['bun.lock', 'bun.lockb'].some((file) => existsSync(join(root, file)))
        ? 'bun'
        : 'npm'
    for (const key of interesting) {
      if (scripts[key]) commands.push(`${pm} run ${key}`)
    }
  } catch {
    /* no package.json */
  }
  return { manifest, languages, conventions, commands }
}
