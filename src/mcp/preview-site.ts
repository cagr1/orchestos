import { existsSync, realpathSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { isBuildArtifact } from '../run/effective-outputs.ts'
import { realPathWithin, safeChildEnv } from '../run/path-policy.ts'
import { buildWeb, detectWeb, outputDir, serveStatic } from '../verify/web.ts'

async function sourceStamp(root: string, signal: AbortSignal, prefix = ''): Promise<string[]> {
  const entries = await readdir(join(root, prefix), { withFileTypes: true })
  const stamps: string[] = []
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    signal.throwIfAborted()
    if (entry.name === '.git' || entry.name === '.orchestos' || entry.name === 'node_modules')
      continue
    const path = join(prefix, entry.name)
    if (isBuildArtifact(path, [])) continue
    if (entry.isDirectory()) stamps.push(...(await sourceStamp(root, signal, path)))
    else if (entry.isFile() || entry.isSymbolicLink()) {
      const info = await stat(join(root, path)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return null
      })
      if (info) stamps.push(JSON.stringify([path, info.size, info.mtimeMs, info.ctimeMs]))
    }
  }
  return stamps
}

function previewFile(path: string): boolean {
  return !path
    .split(/[\\/]/)
    .some(
      (segment) =>
        segment.startsWith('.') || /^(node_modules|orchestos\.config\.yaml)$/i.test(segment),
    )
}

export class PreviewSite {
  private site?: ReturnType<typeof serveStatic>
  private dir?: string
  private builtStamp?: string

  constructor(
    private root: string,
    private canBuild = false,
  ) {}

  get isStatic(): boolean {
    return detectWeb(this.root).kind === 'static' && !existsSync(join(this.root, 'package.json'))
  }

  async url(signal: AbortSignal): Promise<string> {
    const project = detectWeb(this.root)
    if (project.kind === 'none') throw new Error('No website found in the project')
    let dir = project.kind === 'static' ? project.dir : outputDir(this.root)
    if (project.kind === 'build' && this.canBuild) {
      const stamp = (await sourceStamp(this.root, signal)).join('\n')
      if (!dir || stamp !== this.builtStamp) {
        this.builtStamp = undefined
        const error = await buildWeb(this.root, project, {
          timeoutMs: 35_000,
          env: safeChildEnv(),
          signal,
        })
        signal.throwIfAborted()
        if (error) throw new Error(error)
        dir = outputDir(this.root)
        this.builtStamp = stamp
      }
    }
    if (!dir && project.kind === 'build' && !this.canBuild)
      throw new Error('The project has no build yet and this turn is read-only')
    if (
      !dir ||
      !realPathWithin(this.root, dir) ||
      !previewFile(relative(realpathSync(this.root), realpathSync(dir)))
    )
      throw new Error('No static website found in the project build output')
    signal.throwIfAborted()
    if (!this.site || dir !== this.dir) {
      this.site?.stop()
      this.site = serveStatic(dir, previewFile)
      this.dir = dir
    }
    return this.site.url
  }

  close() {
    this.site?.stop()
    this.site = undefined
    this.builtStamp = undefined
  }
}
