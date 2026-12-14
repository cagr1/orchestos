import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadOrcheConfig } from '../../config/load.ts'
import { cliChatAdapterFor } from '../../run/executors/chat-adapters.ts'
import {
  type CliDiscoveryProbe,
  cliSearchPath,
  systemCliDiscoveryProbe,
} from '../../run/executors/cli-discovery.ts'
import {
  type CliHealth,
  type CliHealthProbe,
  createCliHealthReader,
  readCliHealth,
  systemCliHealthProbe,
} from '../../run/executors/cli-health.ts'
import { detectCliInstall } from '../../run/executors/cli-install-method.ts'
import { configuredClis, detectInstalledClis } from '../../run/executors/cli-registry.ts'
import { compareVersions, readLatestFor } from '../../run/executors/cli-updates.ts'
import { taskEngineForCli } from '../../run/executors/task-engines.ts'
import { type CliModelCatalog, readCliModelCatalogsCached } from '../chat-cli-models.ts'
import { jsonResponse } from '../http.ts'

export interface ProviderAuth {
  status: 'ok' | 'missing' | 'unknown'
  account?: string
  plan?: string
}

export interface ProviderSnapshot {
  id: string
  label: string
  installed: boolean
  path: string | null
  version: string | null
  latestVersion: string | null
  updateAvailable: boolean
  auth: ProviderAuth
  models: string[]
  defaultModel?: string
  taskEngine: boolean
  session: 'chat' | 'terminal' | null
  functional: boolean
  broken?: boolean
  authDetail?: string
  checkedAt: number
}

export interface ProviderProbe extends CliHealthProbe {
  readFile(path: string): string | null
}

export const systemProviderProbe: ProviderProbe = {
  ...systemCliHealthProbe,
  readFile(path) {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  },
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function readIdentity(id: string, probe: ProviderProbe): Pick<ProviderAuth, 'account' | 'plan'> {
  if (id !== 'claude' && id !== 'codex') return {}
  const path =
    id === 'claude'
      ? join(probe.home, '.claude.json')
      : // La cuenta que usan chats y tareas: su entorno descarta un CODEX_HOME heredado (p. ej. el de Orca).
        join(probe.home, '.codex', 'auth.json')
  const raw = probe.readFile(path)
  if (raw === null) return {}
  try {
    const data = object(JSON.parse(raw))
    if (!data) return {}
    let identity = id === 'claude' ? object(data.oauthAccount) : undefined
    if (id === 'codex') {
      const idToken = object(data.tokens)?.id_token
      if (typeof idToken === 'string') {
        try {
          identity = object(
            JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')),
          )
        } catch {
          // Malformed identity claims must not expose any part of the token.
        }
      }
    }
    if (id === 'claude' && !identity) return {}
    // Explicit allowlist: neither token objects nor arbitrary auth fields reach the response.
    const account =
      id === 'claude' && typeof identity?.emailAddress === 'string'
        ? identity.emailAddress
        : typeof identity?.email === 'string'
          ? identity.email
          : undefined
    const planValue =
      id === 'claude'
        ? identity?.organizationType
        : object(identity?.['https://api.openai.com/auth'])?.chatgpt_plan_type
    const plan =
      typeof planValue === 'string'
        ? id === 'claude'
          ? planValue.replace(/^claude_/, '')
          : planValue
        : undefined
    return {
      ...(account ? { account } : {}),
      ...(plan ? { plan } : {}),
    }
  } catch {
    return {}
  }
}

/** Isolated instances keep fake probes and their caches out of the process-wide reader. */
export function createProviderReader(
  probe: ProviderProbe = systemProviderProbe,
  dependencies: {
    latest?: typeof readLatestFor
    install?: typeof detectCliInstall
    health?: (refresh?: boolean) => Promise<CliHealth[]>
    detect?: () => ReturnType<typeof detectInstalledClis>
    models?: (clis: ReturnType<typeof detectInstalledClis>) => Promise<CliModelCatalog[]>
    executor?: (root: string) => { agent?: string; model?: string } | undefined
    customClis?: () => ReturnType<
      typeof import('../../run/executors/cli-registry.ts').configuredClis
    >
  } = {},
) {
  const health =
    dependencies.health ??
    (probe === systemProviderProbe ? readCliHealth : createCliHealthReader(probe))
  const latest = dependencies.latest ?? readLatestFor
  const cache = new Map<string, { expires: number; value: ProviderSnapshot }>()
  let pending: Promise<ProviderSnapshot[]> | undefined
  let generation = 0
  const detect = dependencies.detect ?? (() => detectInstalledClis(() => null, probe))
  const models =
    dependencies.models ??
    (async (clis) =>
      (await readCliModelCatalogsCached()).filter((catalog) =>
        clis.some((cli) => cli.id === catalog.id),
      ))
  const read = async (root: string, refresh = false): Promise<ProviderSnapshot[]> => {
    if (refresh) {
      cache.clear()
      pending = undefined
    }
    const detected = detect()
    const statesPromise = health(refresh)
    if (detected.some((cli) => (cache.get(cli.id)?.expires ?? -1) <= probe.now())) {
      if (!pending) {
        const currentGeneration = ++generation
        const cached = new Map(cache)
        const request = (async () => {
          const clis = detected.filter((cli) => (cache.get(cli.id)?.expires ?? -1) <= probe.now())
          const [catalogs, states, versions] = await Promise.all([
            models(clis).catch(() => [] as CliModelCatalog[]),
            statesPromise,
            Promise.all(
              clis.map(async (cli) => {
                const source = (dependencies.install ?? detectCliInstall)(
                  cli.id,
                  cli.path ?? '',
                ).latest
                return source ? latest(source, refresh) : null
              }),
            ),
          ])
          const custom = (dependencies.customClis ?? configuredClis)()
          const fresh = clis.map((cli, index): ProviderSnapshot => {
            const state = states.find((entry) => entry.id === cli.id)
            if (!state) throw new Error(`Missing CLI health for ${cli.id}`)
            const own = custom.find((entry) => entry.id === cli.id)
            return {
              id: cli.id,
              label: cli.label,
              installed: cli.installed,
              path: cli.path,
              version: state.version,
              latestVersion: versions[index] ?? null,
              updateAvailable: hasUpdate(state.version, versions[index] ?? null),
              auth: { ...readIdentity(cli.id, probe), status: state.auth },
              functional: state.functional,
              ...(state.broken ? { broken: true } : {}),
              authDetail: state.authDetail,
              checkedAt: state.checkedAt,
              models: own
                ? [
                    'default',
                    ...(own.modelArgs ? (own.models ?? []).filter((id) => id !== 'default') : []),
                  ]
                : (catalogs.find((entry) => entry.id === cli.id)?.models.map((model) => model.id) ??
                  []),
              taskEngine: taskEngineForCli(cli.id) !== undefined,
              session: cliChatAdapterFor(cli.id)?.terminal
                ? 'terminal'
                : cliChatAdapterFor(cli.id)?.chat
                  ? 'chat'
                  : null,
            }
          })
          if (generation === currentGeneration) {
            for (const value of fresh) {
              const catalog = catalogs.find((entry) => entry.id === value.id)
              if (!value.installed || (value.models.length > 0 && !catalog?.error))
                cache.set(value.id, { value, expires: probe.now() + 30_000 })
              else cache.delete(value.id)
            }
          }
          return detected.map(
            (cli) => fresh.find((value) => value.id === cli.id) ?? cached.get(cli.id)!.value,
          )
        })()
        pending = request
        void request
          .finally(() => {
            if (pending === request) pending = undefined
          })
          .catch(() => {})
      }
      const value = await pending
      // A refreshed request may have replaced the pending read. Use this request's result.
      return withDefault(value, root, await statesPromise)
    }
    return withDefault(
      detected.map((cli) => cache.get(cli.id)!.value),
      root,
      await statesPromise,
    )
  }

  return Object.assign(read, {
    invalidate: () => {
      cache.clear()
      pending = undefined
      generation++
    },
  })

  function withDefault(
    value: ProviderSnapshot[],
    root: string,
    states: CliHealth[],
  ): ProviderSnapshot[] {
    const executor = (
      dependencies.executor ?? ((directory) => loadOrcheConfig(directory).roles.executor)
    )(root)
    return value.map((cli) => {
      const state = states.find((entry) => entry.id === cli.id)
      if (!state) throw new Error(`Missing CLI health for ${cli.id}`)
      return {
        ...cli,
        installed: state.installed,
        path: state.path,
        version: state.version,
        updateAvailable: hasUpdate(state.version, cli.latestVersion),
        auth: { ...cli.auth, status: state.auth },
        functional: state.functional,
        ...(state.broken ? { broken: true } : {}),
        authDetail: state.authDetail,
        checkedAt: state.checkedAt,
        ...(executor?.agent === cli.id && executor.model ? { defaultModel: executor.model } : {}),
      }
    })
  }
}

function hasUpdate(installed: string | null, latest: string | null): boolean {
  return Boolean(installed && latest && compareVersions(installed, latest) < 0)
}

export const readProviders = createProviderReader()

const CLI_CATALOG = [
  {
    id: 'grok',
    label: 'Grok Build',
    command: 'grok',
    installUrl: 'https://docs.grok.com/build/overview',
  },
  {
    id: 'minimax',
    label: 'MiniMax Code',
    command: 'mcode',
    installUrl: 'https://github.com/MiniMax-AI/minimax-code',
  },
  {
    id: 'muse',
    label: 'Muse Code',
    command: 'muse',
    installUrl: 'https://dev.meta.ai/docs/muse-code',
  },
  {
    id: 'cursor',
    label: 'Cursor CLI',
    command: 'cursor-agent',
    installUrl: 'https://cursor.com/cli',
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot CLI',
    command: 'copilot',
    installUrl: 'https://github.com/github/copilot-cli',
  },
  {
    id: 'antigravity',
    label: 'Antigravity CLI',
    command: 'agy',
    installUrl: 'https://antigravity.google/docs/getting-started/?tab=cli',
  },
  {
    id: 'qwen',
    label: 'Qwen Code',
    command: 'qwen',
    installUrl: 'https://github.com/QwenLM/qwen-code',
  },
  {
    id: 'mistral',
    label: 'Mistral Vibe',
    command: 'vibe',
    installUrl: 'https://github.com/mistralai/mistral-vibe',
  },
  {
    id: 'factory',
    label: 'Factory Droid',
    command: 'droid',
    installUrl: 'https://docs.factory.com/droid-cli/quickstart',
  },
  { id: 'amp', label: 'Amp', command: 'amp', installUrl: 'https://ampcode.com/docs/cli' },
]

export async function handleApiProviders(
  url: URL,
  root = process.cwd(),
  reader = readProviders,
  probe: CliDiscoveryProbe = systemCliDiscoveryProbe,
): Promise<Response> {
  const searchPath = cliSearchPath(probe)
  const catalog = CLI_CATALOG.map((cli) => ({
    ...cli,
    installed: probe.which(cli.command, searchPath) !== null,
  }))
  return jsonResponse({
    providers: await reader(root, url.searchParams.get('refresh') === '1'),
    catalog,
  })
}
