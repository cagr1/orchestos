import { readCliHealth } from '../../run/executors/cli-health.ts'
import type { CliInstallMethod } from '../../run/executors/cli-install-method.ts'
import { cliInstallReason, detectCliInstall } from '../../run/executors/cli-install-method.ts'
import { allClis } from '../../run/executors/cli-registry.ts'
import { compareVersions, readLatestFor } from '../../run/executors/cli-updates.ts'
import { redactSensitive } from '../../security/secrets.ts'
import { jsonResponse } from '../http.ts'

/**
 * La salida de npm/brew puede traer credenciales del registro: antes de mostrarla o guardarla se quita la línea entera
 * que las menciona (más robusto que recortar el valor, que cambia de forma: cabecera, JSON, `.npmrc`).
 */
export function redactUpdateOutput(output: string): string {
  return redactSensitive(output)
    .split('\n')
    .map((line) =>
      /authorization|_auth|password|passwd|secret|token|\/\/[^\s/@]+:[^\s/@]+@/i.test(line)
        ? '[REDACTED line]'
        : line,
    )
    .join('\n')
}

export interface CliUpdateEntry {
  id: string
  label: string
  version: string | null
  latestVersion: string | null
  updateAvailable: boolean
  method: CliInstallMethod
  canUpdate: boolean
  reason?: string
  /** Salida del último update fallido, mientras siga pendiente: recargar la página no la pierde. */
  lastFailure?: { output: string; at: number; from: string | null }
}
export function createCliUpdateStatus(
  dependencies: {
    health?: typeof readCliHealth
    detect?: typeof detectCliInstall
    latest?: typeof readLatestFor
    now?: () => number
  } = {},
) {
  let clis: CliUpdateEntry[] = []
  let checkedAt: number | null = null
  let pending: Promise<void> | undefined
  let generation = 0
  const failures = new Map<string, { output: string; at: number; from: string | null }>()
  const now = dependencies.now ?? Date.now
  function refresh(): Promise<void> {
    const current = generation
    let task: Promise<void>
    task = (async () => {
      const states = await (dependencies.health ?? readCliHealth)()
      const entries = await Promise.all(
        states
          .filter(
            (state) =>
              state.installed && state.path && ['claude', 'codex', 'opencode'].includes(state.id),
          )
          .map(async (state): Promise<CliUpdateEntry> => {
            const install = (dependencies.detect ?? detectCliInstall)(state.id, state.path ?? '')
            const latestVersion = install.latest
              ? await (dependencies.latest ?? readLatestFor)(install.latest)
              : null
            const label = allClis().find((cli) => cli.id === state.id)?.label ?? state.id
            return {
              id: state.id,
              label,
              version: state.version,
              latestVersion,
              updateAvailable: Boolean(
                state.version && latestVersion && compareVersions(state.version, latestVersion) < 0,
              ),
              method: install.method,
              canUpdate: install.command !== null,
              ...(install.command === null
                ? { reason: cliInstallReason(label, install.realPath) }
                : {}),
            }
          }),
      )
      if (current === generation) {
        clis = entries
        checkedAt = now()
      }
    })()
      .catch(() => {
        if (current === generation) checkedAt = now()
      })
      .finally(() => {
        if (pending === task) pending = undefined
      })
    pending = task
    return task
  }
  const read = (url: URL) => {
    if (
      !pending &&
      (checkedAt === null ||
        now() - checkedAt >= 30 * 60_000 ||
        url.searchParams.get('refresh') === '1')
    )
      refresh()
    return jsonResponse({
      checking: pending !== undefined,
      checkedAt,
      clis: clis.map((cli) => {
        // Solo mientras el CLI siga en la versión desde la que falló: instalar por fuera lo deja viejo.
        const lastFailure = failures.get(cli.id)
        return lastFailure && cli.updateAvailable && lastFailure.from === cli.version
          ? { ...cli, lastFailure }
          : cli
      }),
    })
  }
  return Object.assign(read, {
    record: (id: string, ok: boolean, output: string, from: string | null) => {
      if (ok) failures.delete(id)
      else
        failures.set(id, {
          output: redactUpdateOutput(output).slice(-4_000),
          at: now(),
          from,
        })
    },
    invalidate: () => {
      generation++
      checkedAt = null
    },
    refreshNow: () => {
      generation++
      return refresh()
    },
  })
}
export const handleApiCliUpdates = createCliUpdateStatus()
