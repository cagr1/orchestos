import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import { orchestosDir } from '../config/orchestos-home.ts'
import { getProjectById } from '../db/projects.ts'
import { devPortProbe, listDevProcesses, liveDevServers, startDevProcess } from './dev-processes.ts'
import { SHUTDOWN_GRACE_MS } from './shutdown-signals.ts'

const MAX_AGE_MS = 2 * 60_000
const savedServers = z.object({
  savedAt: z.number(),
  servers: z.array(
    z.object({
      project: z.string(),
      root: z.string(),
      command: z.string(),
      origin: z.enum(['preview', 'agent']).optional(),
      port: z.number().int().optional(),
    }),
  ),
})
const savedPath = () => join(orchestosDir(), 'dev-servers-restart.json')

export function saveDevServers(): void {
  const path = savedPath()
  const servers = liveDevServers()
  if (!servers.length) {
    rmSync(path, { force: true })
    return
  }
  mkdirSync(orchestosDir(), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify({ savedAt: Date.now(), servers }), { mode: 0o600 })
  renameSync(temporary, path)
}

/** El cierre de Update: el único que guarda los servidores; Ctrl+C y las señales no pasan por aquí. */
export function shutdownForUpdate(
  cleanup: () => Promise<unknown>,
  exit: (code: number) => void = (code) => process.exit(code),
): void {
  try {
    saveDevServers()
  } catch (error) {
    console.error('[dashboard] Could not save dev servers', error)
  }
  const force = setTimeout(() => exit(0), SHUTDOWN_GRACE_MS)
  void cleanup()
    .catch((error) => console.error('[dashboard] Restart cleanup failed', error))
    .finally(() => {
      clearTimeout(force)
      exit(0)
    })
}

export async function restoreDevServers(
  findProject: (id: string) => { path: string; removed_at?: unknown } | null = getProjectById,
  portWaitMs = SHUTDOWN_GRACE_MS + 1_000,
): Promise<void> {
  const path = savedPath()
  if (!existsSync(path)) return
  const text = readFileSync(path, 'utf8')
  // Antes de lanzar: un arranque que falla no puede repetirse en cada reinicio.
  rmSync(path, { force: true })
  const saved = parseJson(savedServers, text)
  if (!saved.ok || Date.now() - saved.data.savedAt > MAX_AGE_MS) return
  await Promise.all(
    saved.data.servers.map(async ({ project, root, command, origin, port }) => {
      try {
        const known = findProject(project)
        if (!known || known.removed_at || known.path !== root || !existsSync(root)) return
        // El dashboard anterior puede seguir soltando el puerto.
        const deadline = Date.now() + portWaitMs
        while (port !== undefined && (await devPortProbe.inUse(port)) && Date.now() < deadline)
          await Bun.sleep(100)
        if (listDevProcesses(project).some((entry) => entry.code === null)) return
        await startDevProcess(project, root, { command }, origin, port)
      } catch (error) {
        console.error('[dashboard] Could not restore a dev server', error)
      }
    }),
  )
}
