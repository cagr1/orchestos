import { execFile } from 'node:child_process'
import { redactSensitive } from '../../security/secrets.ts'
import { errorResponse, jsonResponse } from '../http.ts'
import type { DashboardBuildResponse } from '../types.ts'

type Language = 'en' | 'es'
type Comparison = Pick<DashboardBuildResponse, 'behind' | 'commits'> & { ahead: number }

export interface DashboardBuildProbe {
  readGit(root: string, args: string[]): string | null
  run(root: string, command: [string, ...string[]], timeout?: number): Promise<void>
}

export const systemDashboardBuildProbe: DashboardBuildProbe = {
  readGit(root, args) {
    try {
      const result = Bun.spawnSync(['git', ...args], {
        cwd: root,
        stdout: 'pipe',
        stderr: 'ignore',
        timeout: 2_000,
      })
      return result.exitCode === 0 ? result.stdout.toString().trim() : null
    } catch {
      return null
    }
  },
  run(root, [file, ...args], timeout) {
    return new Promise((resolve, reject) => {
      execFile(
        file,
        args,
        {
          cwd: root,
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
          timeout,
          killSignal: 'SIGKILL',
          windowsHide: true,
        },
        (error, stdout, stderr) => {
          if (error) reject(new Error(stderr || stdout || error.message))
          else resolve()
        },
      )
    })
  },
}

const FETCH_INTERVAL_MS = 10 * 60_000
const FETCH_TIMEOUT_MS = 20_000
const PULL_TIMEOUT_MS = 60_000
const BUILD_TIMEOUT_MS = 5 * 60_000

/** Un remoto `https://usuario:token@…` no puede llegar a la UI en un mensaje de error. */
export function scrubError(error: unknown): string {
  const text = (error instanceof Error ? error.message : String(error)).trim()
  return redactSensitive(text).replace(/([a-z][\w+.-]*:\/\/)[^\s/@]+@/gi, '$1***@')
}

const reasons = {
  branch: ['Switch to master to update.', 'Cambia a master para actualizar.'],
  upstream: ['Could not compare with origin/master.', 'No se pudo comparar con origin/master.'],
  ahead: [
    'Local commits are absent from origin/master.',
    'Hay commits locales fuera de origin/master.',
  ],
  chat: ['A chat turn is active.', 'Hay un turno de chat activo.'],
  task: ['A task run is active.', 'Hay una tarea en ejecución.'],
  updating: ['The dashboard is already updating.', 'El dashboard ya se está actualizando.'],
  current: ['The dashboard is up to date.', 'El dashboard está al día.'],
}

type Reason = keyof typeof reasons
const reasonText = (reason: Reason, language: Language) =>
  reasons[reason][language === 'es' ? 1 : 0] ?? reason

export function createDashboardBuildHandler(
  root: string,
  options: {
    hasActiveChatTurns: () => boolean
    hasActiveTaskRuns: () => boolean
    /** Lanza el proceso que reemplaza al dashboard; `cancel` lo mata si al final no se reinicia. */
    launchRestart: () => Promise<{ log: string; cancel: () => void }>
    shutdown: () => void
    probe?: DashboardBuildProbe
    now?: () => number
  },
) {
  const { probe = systemDashboardBuildProbe, now = Date.now } = options
  const startedAt = new Date(now()).toISOString()
  const git = (...args: string[]) => probe.readGit(root, args)
  const startCommit = git('rev-parse', 'HEAD')
  // Se compara contra el lockfile con el que arrancó este proceso: un install fallido se repite al reintentar.
  const startLock = git('rev-parse', '--verify', 'HEAD:bun.lock')
  let comparison: { head: string; data: Comparison } | undefined
  let lastFetch = -Infinity
  let fetchError: string | undefined
  let fetching: Promise<void> | undefined
  let updating = false

  function refresh() {
    if (fetching) return fetching
    if (now() - lastFetch < FETCH_INTERVAL_MS) return
    lastFetch = now()
    fetching = Promise.resolve()
      .then(() =>
        probe.run(root, ['git', 'fetch', '--quiet', 'origin', 'master'], FETCH_TIMEOUT_MS),
      )
      .then(() => {
        fetchError = undefined
        comparison = undefined
      })
      .catch((error) => {
        fetchError = scrubError(error)
      })
      .finally(() => {
        fetching = undefined
      })
    return fetching
  }

  function readComparison(): Comparison | undefined {
    const behind = git('rev-list', '--count', 'HEAD..origin/master')
    const ahead = git('rev-list', '--count', 'origin/master..HEAD')
    if (behind === null || ahead === null) return
    const log = Number(behind) ? git('log', '-10', '--format=%h%x09%s', 'HEAD..origin/master') : ''
    if (log === null) return
    return {
      behind: Number(behind),
      ahead: Number(ahead),
      commits: log
        ? log.split('\n').map((line) => {
            const tab = line.indexOf('\t')
            return tab === -1
              ? { hash: line, subject: '' }
              : { hash: line.slice(0, tab), subject: line.slice(tab + 1) }
          })
        : [],
    }
  }

  function unsafeReason(data: Comparison | undefined): Reason | undefined {
    if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'master') return 'branch'
    if (!data) return 'upstream'
    if (data.ahead > 0) return 'ahead'
    if (options.hasActiveChatTurns()) return 'chat'
    if (options.hasActiveTaskRuns()) return 'task'
  }

  return {
    start: refresh,
    async get(language: Language = 'en') {
      await refresh()
      const headCommit = git('rev-parse', 'HEAD')
      if (headCommit && comparison?.head !== headCommit) {
        const data = readComparison()
        if (data) comparison = { head: headCommit, data }
      }
      const data = comparison?.head === headCommit ? comparison.data : undefined
      const unsafe = updating ? 'updating' : unsafeReason(data)
      const info: DashboardBuildResponse = {
        startedAt,
        startCommit,
        headCommit,
        behind: data?.behind ?? 0,
        commits: data?.commits ?? [],
        fetchError,
        update: unsafe ? { safe: false, reason: reasonText(unsafe, language) } : { safe: true },
      }
      return jsonResponse(info)
    },
    async post(language: Language = 'en') {
      if (updating) return errorResponse(reasonText('updating', language), 409)
      updating = true
      let restarting = false
      try {
        await refresh()
        const data = readComparison()
        const unsafe = unsafeReason(data)
        if (!data || unsafe) return errorResponse(reasonText(unsafe ?? 'upstream', language), 409)
        if (data.behind > 0) {
          await probe.run(root, ['git', 'pull', '--ff-only', 'origin', 'master'], PULL_TIMEOUT_MS)
          comparison = undefined
        } else if (!startCommit || git('rev-parse', 'HEAD') === startCommit) {
          return errorResponse(reasonText('current', language), 409)
        }
        if (git('rev-parse', '--verify', 'HEAD:bun.lock') !== startLock)
          await probe.run(root, [process.execPath, 'install'], BUILD_TIMEOUT_MS)
        await probe.run(root, [process.execPath, 'run', 'build:app'], BUILD_TIMEOUT_MS)
        // Turns and tasks can begin while the build is running.
        const beforeRestart = unsafeReason(readComparison())
        if (beforeRestart) return errorResponse(reasonText(beforeRestart, language), 409)
        const { log, cancel } = await options.launchRestart()
        // Un turno pudo empezar mientras arrancaba el reemplazo: se descarta y este proceso sigue.
        const duringLaunch = unsafeReason(readComparison())
        if (duringLaunch) {
          cancel()
          return errorResponse(reasonText(duringLaunch, language), 409)
        }
        restarting = true
        setTimeout(options.shutdown, 0)
        return jsonResponse({ startedAt, log }, 202)
      } catch (error) {
        return errorResponse(scrubError(error), 500)
      } finally {
        if (!restarting) updating = false
      }
    },
  }
}

export type DashboardBuildHandler = ReturnType<typeof createDashboardBuildHandler>
