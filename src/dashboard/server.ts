import { realpathSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { badRequest, readBody, z } from '../boundary/index.ts'
import { resolveDashboardPaths } from '../cli-dashboard-paths.ts'
import { getChatSession } from '../db/chat-sessions.ts'
import { reconcileChatTurns } from '../db/chat-turns.ts'
import { listProjects as attemptProjects } from '../db/projects.ts'
import { listRunsByTaskId as attemptRuns } from '../db/runs.ts'
import { listTaskRunWatch } from '../db/task-run-watch.ts'
import { stopPreviewProxies } from '../preview/proxy.ts'
import { pruneAttempts } from '../run/attempts.ts'
import { applyCliSearchPath } from '../run/executors/cli-discovery.ts'
import { stopCodexAppServers } from '../run/executors/codex-app-server.ts'
import { killAllTrees } from '../run/process-tree.ts'
import { startStorageRetention } from '../storage/retention.ts'
import { guardRequest, loadOrCreateDashboardToken, withPageToken } from './auth-token.ts'
import { scheduleChatFollowups, startChatFollowups } from './chat-followups.ts'
import {
  describeDevStart,
  devPortOwner,
  devProcessInfo,
  getDevProcess,
  listAllDevServers,
  listDevProcesses,
  projectServerCandidates,
  restartDevProcess,
  startDevProcess,
  stopDevProcess,
  stopDevProcesses,
  subscribeDevProcess,
} from './dev-processes.ts'
import { restoreDevServers, shutdownForUpdate } from './dev-restart.ts'
import {
  handleApiChat,
  handleApiChatCliCommands,
  handleApiChatCliModels,
  handleApiChatDefaultAgent,
  handleApiChatModels,
  handleApiChatTaskBarClick,
  handleApiChatTaskBarEvents,
  handleApiChatUpload,
} from './handlers/chat.ts'
import {
  handleApiChatActivity,
  handleApiChatDocument,
  handleApiChatSessionArchive,
  handleApiChatSessionChanges,
  handleApiChatSessionCliCommand,
  handleApiChatSessionConsole,
  handleApiChatSessionContext,
  handleApiChatSessionDelete,
  handleApiChatSessionExec,
  handleApiChatSessionMessages,
  handleApiChatSessionPatch,
  handleApiChatSessionRestoreChanges,
  handleApiChatSessionRewind,
  handleApiChatSessionStop,
  handleApiChatSessionsCreate,
  handleApiChatSessionsList,
  handleApiChatSessionTimeline,
  handleApiChatSessionTurnStatus,
  handleApiSessionMessageDecision,
} from './handlers/chat-sessions.ts'
import { hasActiveChatTurns, interruptActiveChatTurns } from './handlers/chat-turn-registry.ts'
import { handleApiCheckResult } from './handlers/check-result.ts'
import { handleApiCliUpdates } from './handlers/cli-update-status.ts'
import { handleApiClisGet, handleApiClisSet } from './handlers/clis.ts'
import { handleApiConfigGet, handleApiConfigInit, handleApiConfigSet } from './handlers/config.ts'
import {
  createDashboardBuildHandler,
  type DashboardBuildHandler,
} from './handlers/dashboard-build.ts'
import {
  handleApiDictationGet,
  handleApiDictationInstall,
  handleApiDictationPost,
  handleApiDictationPrepare,
} from './handlers/dictation.ts'
import {
  handleApiExplorerFile,
  handleApiExplorerSearch,
  handleApiExplorerTree,
  handleApiExplorerWrite,
} from './handlers/explorer.ts'
import { handleApiGitChanges, handleApiGitDiff } from './handlers/git-changes.ts'
import {
  handleApiInstincts,
  handleApiInstinctsApprove,
  handleApiInstinctsBulkDelete,
  handleApiInstinctsCreate,
  handleApiInstinctsDelete,
  handleApiInstinctsGraduate,
  handleApiInstinctsPropose,
  handleApiInstinctsReject,
  handleApiInstinctsStatus,
  handleApiInstinctsUpdate,
} from './handlers/instincts.ts'
import {
  handleApiMemory,
  handleApiMemoryBulkDelete,
  handleApiMemoryConflictResolve,
  handleApiMemoryConflicts,
  handleApiMemoryDelete,
} from './handlers/memory.ts'
import { handleApiModelCatalog } from './handlers/model-catalog.ts'
import {
  handleApiPlan,
  handleApiPlanDependencies,
  handleApiPlanPrepareClose,
} from './handlers/plan.ts'
import { handleApiPlanDoc } from './handlers/plan-doc.ts'
import {
  handleApiPreviewCapture,
  handleApiPreviewProxy,
  handleApiPreviewShot,
  handleApiPreviewUrl,
  handleApiVerifyShot,
} from './handlers/previews.ts'
import { handleApiProfileGet, handleApiProfilePut } from './handlers/profile.ts'
import {
  handleApiNatural,
  handleApiProjectContextCreate,
  handleApiProjectContextGet,
  handleApiProjectDetect,
  handleApiProjectGit,
} from './handlers/project.ts'
import {
  handleApiProjectBranches,
  handleApiProjectChoose,
  handleApiProjectClone,
  handleApiProjectCloneLocation,
  handleApiProjectDelete,
  handleApiProjectGitInit,
  handleApiProjectPatch,
  handleApiProjectPurge,
  handleApiProjects,
} from './handlers/projects.ts'
import { handleApiProviderUpdate } from './handlers/provider-update.ts'
import { handleApiProviders } from './handlers/providers.ts'
import { handleApiRunGraph, handleApiRunGraphStatus } from './handlers/run-graph.ts'
import {
  handleApiRunApproval,
  handleApiRuns,
  handleApiRunsAnalyze,
  handleApiRunsBulkDelete,
  handleApiRunsDelete,
  handleApiRunsRevert,
} from './handlers/runs.ts'
import { handleApiSessionStatus } from './handlers/session-status.ts'
import {
  handleApiBrowserInstall,
  handleApiHealth,
  handleApiProvidersLocal,
  handleApiSettingsGet,
  handleApiSettingsPost,
  handleApiSetup,
  handleApiSetupApiKey,
} from './handlers/setup.ts'
import {
  handleApiSkillEnabled,
  handleApiSkillPhases,
  handleApiSkillsBuild,
  handleApiSkillsCreate,
  handleApiSkillsCurate,
  handleApiSkillsDelete,
  handleApiSkillsExport,
  handleApiSkillsGet,
  handleApiSkillsImport,
  handleApiSkillsLibrary,
  handleApiSkillsLibraryFind,
  handleApiSkillsLibraryRemove,
  handleApiSkillsList,
  handleApiSkillsProImport,
  handleApiSkillsProList,
  handleApiSkillsRegistryImport,
  handleApiSkillsRegistryList,
  handleApiSkillsUpdate,
} from './handlers/skills.ts'
import {
  handleApiSpecs,
  handleApiSpecsApprove,
  handleApiSpecsApproveDesign,
  handleApiSpecsArchive,
  handleApiSpecsBulkDelete,
  handleApiSpecsCreate,
  handleApiSpecsDelete,
  handleApiSpecsDraft,
  handleApiSpecsLint,
} from './handlers/specs.ts'
import {
  handleApiStorage,
  handleApiStorageClean,
  handleApiStorageRetention,
} from './handlers/storage.ts'
import {
  handleApiSystemEnginesExternalAvailability,
  handleApiSystemReset,
} from './handlers/system.ts'
import { reconcileTaskRuns } from './handlers/task-run-reconcile.ts'
import {
  handleApiSystemExecutorModes,
  handleApiTaskLaunch,
  handleApiTasks,
  handleApiTasksApply,
  handleApiTasksBulkDelete,
  handleApiTasksCommitRun,
  handleApiTasksCreate,
  handleApiTasksDelete,
  handleApiTasksDiagnose,
  handleApiTasksExplain,
  handleApiTasksInit,
  handleApiTasksRun,
  handleApiTasksSteps,
  handleApiTasksStop,
} from './handlers/tasks.ts'
import {
  handleApiEscapeDelete,
  handleApiEscapeScenarioDelete,
  handleApiUsage,
} from './handlers/usage.ts'
import { handleApiVerification } from './handlers/verification.ts'
import { errorResponse, isSameOrigin, jsonResponse, serveStatic, withApiNoStore } from './http.ts'
import { localSites } from './local-sites.ts'
import { ownsRow, requestScope } from './ownership.ts'
import { type LiveRole, PreviewLiveRegistry } from './preview-live.ts'
import {
  type DashboardProjectContext,
  DashboardProjectError,
  isGeneralScopeRequest,
} from './project-context.ts'
import { launchDashboardRestart } from './restart.ts'
import { installShutdownSignals } from './shutdown-signals.ts'
import { createTerminalSession, resolveShellCommand, stopTerminalSessions } from './terminal.ts'
import { DEFAULT_PORT } from './types.ts'
import { ensureFreshUiBundle, uiBundleWarning, withUiBundleWarning } from './ui-bundle.ts'

async function withDashboardProject(
  req: Request,
  handler: (project: DashboardProjectContext) => Response | Promise<Response>,
  options: { requireProject?: boolean } = {},
): Promise<Response> {
  try {
    const scope = requestScope(req)
    if (options.requireProject && scope.kind === 'none')
      return errorResponse('project required', 400)
    const context =
      scope.kind === 'project'
        ? { id: scope.id, root: scope.root, source: 'request' as const }
        : { id: null, root: realpathSync(resolve('.')), source: 'legacy-cwd' as const }
    return await handler(context)
  } catch (error) {
    if (error instanceof DashboardProjectError) return errorResponse(error.message, error.status)
    return errorResponse(error instanceof Error ? error.message : String(error), 500)
  }
}

export async function route(
  req: Request,
  port: number,
  dashboardBuild?: DashboardBuildHandler,
): Promise<Response> {
  const url = new URL(req.url)
  const method = req.method

  if (
    (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') &&
    !isSameOrigin(req, port)
  ) {
    return errorResponse('Forbidden', 403)
  }

  const sessionRoute = url.pathname.match(/^\/api\/chat\/sessions\/([^/]+)/)
  let sessionId = sessionRoute?.[1] ? decodeURIComponent(sessionRoute[1]) : null
  if (method === 'POST' && url.pathname === '/api/check-result') {
    return withDashboardProject(req, (project) => handleApiCheckResult(req, project), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname === '/api/verification') {
    return withDashboardProject(req, (project) => handleApiVerification(req, project), {
      requireProject: true,
    })
  }
  if ((url.pathname === '/api/chat' || url.pathname === '/api/chat/upload') && method === 'POST') {
    try {
      const body = (await req.clone().json()) as { sessionId?: unknown }
      if (typeof body.sessionId === 'string') sessionId = body.sessionId
    } catch {}
  }
  if (sessionId) {
    try {
      const scope = requestScope(req, false)
      const session = getChatSession(sessionId)
      if (!session || !ownsRow(scope, session.project_id))
        return errorResponse('Chat session not found', 404)
    } catch (error) {
      if (error instanceof DashboardProjectError) return errorResponse(error.message, error.status)
      return errorResponse('Chat session not found', 404)
    }
  }

  if (
    (method === 'GET' || method === 'POST') &&
    /^\/api\/runs\/[^/]+\/approval$/.test(url.pathname)
  )
    return withDashboardProject(req, (project) => handleApiRunApproval(req, url, project.id))

  if (method === 'POST' && url.pathname === '/api/runs/analyze') {
    return withDashboardProject(req, (project) => handleApiRunsAnalyze(req, project.id))
  }
  const verifyShot = url.pathname.match(/^\/api\/runs\/([^/]+)\/screenshots\/([^/]+)$/)
  if (method === 'GET' && verifyShot)
    return withDashboardProject(req, (project) =>
      handleApiVerifyShot(verifyShot[1]!, verifyShot[2]!, project.id),
    )
  if (method === 'GET' && (url.pathname === '/api/runs' || url.pathname.startsWith('/api/runs/'))) {
    return withDashboardProject(req, (project) => handleApiRuns(url, project.id))
  }
  if (method === 'GET' && url.pathname === '/api/storage') return handleApiStorage(url)
  if (method === 'POST' && url.pathname === '/api/storage/clean') return handleApiStorageClean(req)
  if (method === 'PUT' && url.pathname === '/api/storage/retention')
    return handleApiStorageRetention(req)
  const escapeMatch = url.pathname.match(/^\/api\/escapes\/([^/]+)$/)
  if (method === 'DELETE' && escapeMatch)
    return withDashboardProject(
      req,
      (project) => handleApiEscapeDelete(String(escapeMatch[1]), String(project.id)),
      {
        requireProject: true,
      },
    )
  const scenarioMatch = url.pathname.match(/^\/api\/escapes\/([^/]+)\/scenario$/)
  if (method === 'DELETE' && scenarioMatch)
    return withDashboardProject(
      req,
      (project) => handleApiEscapeScenarioDelete(String(scenarioMatch[1]), String(project.id)),
      {
        requireProject: true,
      },
    )
  if (method === 'GET' && url.pathname === '/api/usage') {
    return handleApiUsage()
  }
  if (method === 'GET' && url.pathname === '/api/session/status') {
    return withDashboardProject(req, (project) => handleApiSessionStatus(project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname === '/api/plan') {
    return withDashboardProject(
      req,
      (project) =>
        project.root === realpathSync(resolve('.'))
          ? handleApiPlan(project.root)
          : jsonResponse({ items: [], unavailable: 'plan-not-per-project' }),
      { requireProject: true },
    )
  }
  if (method === 'GET' && url.pathname === '/api/plan/doc') {
    return withDashboardProject(req, (project) => handleApiPlanDoc(project.root), {
      requireProject: true,
    })
  }
  if (method === 'PUT' && /^\/api\/plan\/items\/[^/]+\/dependencies$/.test(url.pathname)) {
    return withDashboardProject(
      req,
      (project) =>
        project.root === realpathSync(resolve('.'))
          ? handleApiPlanDependencies(req, project.root)
          : errorResponse('Plan per project is not available yet', 409),
      { requireProject: true },
    )
  }
  if (method === 'POST' && /^\/api\/plan\/items\/[^/]+\/prepare-close$/.test(url.pathname)) {
    return withDashboardProject(
      req,
      (project) =>
        project.root === realpathSync(resolve('.'))
          ? handleApiPlanPrepareClose(req, project.root)
          : errorResponse('Plan per project is not available yet', 409),
      { requireProject: true },
    )
  }
  if (method === 'DELETE' && url.pathname.match(/^\/api\/runs\/[^/]+$/)) {
    return withDashboardProject(req, (project) => handleApiRunsDelete(url, project.id))
  }
  if (method === 'POST' && /^\/api\/runs\/[^/]+\/revert$/.test(url.pathname)) {
    return withDashboardProject(req, (project) => handleApiRunsRevert(url, project), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname === '/api/runs/bulk-delete') {
    return withDashboardProject(req, (project) => handleApiRunsBulkDelete(req, project.id))
  }
  if (method === 'GET' && url.pathname === '/api/tasks') {
    return withDashboardProject(req, (project) =>
      project.id ? handleApiTasks(project.root) : jsonResponse({ exists: false, tasks: [] }),
    )
  }
  if (method === 'GET' && /^\/api\/tasks\/launches\/[^/]+$/.test(url.pathname)) {
    return withDashboardProject(req, (project) =>
      handleApiTaskLaunch(url, project.root, project.id),
    )
  }
  // v0.12 / Bloque D.1.a — ruta literal DEBE ir antes de los regex `/api/tasks/[^/]+/...`
  // para que `init` no sea interpretado como un task id.
  if (method === 'POST' && url.pathname === '/api/tasks/init') {
    return withDashboardProject(req, (project) => handleApiTasksInit(project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname === '/api/tasks') {
    return withDashboardProject(req, (project) => handleApiTasksCreate(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname.match(/^\/api\/tasks\/[^/]+\/apply$/)) {
    return withDashboardProject(req, (project) => handleApiTasksApply(url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname.match(/^\/api\/tasks\/[^/]+\/run$/)) {
    return withDashboardProject(
      req,
      (project) => handleApiTasksRun(req, url, project.root, project.id),
      { requireProject: true },
    )
  }
  if (method === 'POST' && url.pathname.match(/^\/api\/tasks\/[^/]+\/stop$/)) {
    return withDashboardProject(req, (project) => handleApiTasksStop(url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname.match(/^\/api\/tasks\/[^/]+\/commit-run$/)) {
    return withDashboardProject(
      req,
      (project) => handleApiTasksCommitRun(req, url, project.root, project.id),
      { requireProject: true },
    )
  }
  if (method === 'DELETE' && url.pathname.match(/^\/api\/tasks\/[^/]+$/)) {
    return withDashboardProject(req, (project) => handleApiTasksDelete(url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname === '/api/tasks/bulk-delete') {
    return withDashboardProject(req, (project) => handleApiTasksBulkDelete(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname.match(/^\/api\/tasks\/[^/]+\/diagnose$/)) {
    return withDashboardProject(req, (project) => handleApiTasksDiagnose(url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname.match(/^\/api\/tasks\/[^/]+\/explain$/)) {
    return withDashboardProject(req, (project) => handleApiTasksExplain(url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname.match(/^\/api\/tasks\/[^/]+\/steps$/)) {
    return withDashboardProject(
      req,
      (project) =>
        project.id === null
          ? errorResponse('Task not found', 404)
          : handleApiTasksSteps(url, project.root, project.id),
      { requireProject: true },
    )
  }
  if (method === 'POST' && url.pathname === '/api/run/graph') {
    return withDashboardProject(req, (project) => handleApiRunGraph(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname === '/api/run/graph/status') {
    return withDashboardProject(req, (project) => handleApiRunGraphStatus(project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname === '/api/instincts') {
    return withDashboardProject(req, (project) => handleApiInstincts(project.id))
  }
  if (method === 'POST' && url.pathname === '/api/instincts') {
    return withDashboardProject(req, (project) => handleApiInstinctsCreate(req, project.id))
  }
  if (method === 'POST' && url.pathname.match(/^\/api\/instincts\/([^/]+)\/approve$/)) {
    return withDashboardProject(req, (project) => handleApiInstinctsApprove(url, project.id))
  }
  if (method === 'POST' && url.pathname.match(/^\/api\/instincts\/([^/]+)\/reject$/)) {
    return withDashboardProject(req, (project) => handleApiInstinctsReject(url, project.id))
  }
  if (method === 'POST' && /^\/api\/instincts\/[^/]+\/status$/.test(url.pathname)) {
    return withDashboardProject(req, (project) => handleApiInstinctsStatus(req, url, project.id))
  }
  if (method === 'POST' && /^\/api\/instincts\/[^/]+\/graduate$/.test(url.pathname)) {
    return withDashboardProject(
      req,
      (project) => handleApiInstinctsGraduate(req, url, project.root, project.id),
      { requireProject: true },
    )
  }
  if (method === 'PATCH' && url.pathname.match(/^\/api\/instincts\/[^/]+$/)) {
    return withDashboardProject(req, (project) => handleApiInstinctsUpdate(req, url, project.id))
  }
  if (method === 'DELETE' && url.pathname.match(/^\/api\/instincts\/[^/]+$/)) {
    return withDashboardProject(req, (project) => handleApiInstinctsDelete(url, project.id))
  }
  if (method === 'POST' && url.pathname === '/api/instincts/bulk-delete') {
    return withDashboardProject(req, (project) => handleApiInstinctsBulkDelete(req, project.id))
  }
  if (method === 'POST' && url.pathname === '/api/instincts/propose') {
    return withDashboardProject(req, (project) => handleApiInstinctsPropose(req, project.id))
  }

  if (method === 'GET' && url.pathname === '/api/profile') return handleApiProfileGet()
  if (method === 'PUT' && url.pathname === '/api/profile') return handleApiProfilePut(req)

  if (method === 'POST' && url.pathname === '/api/skills/library') {
    return handleApiSkillsLibrary(req)
  }
  if (method === 'POST' && url.pathname === '/api/skills/library/find') {
    return handleApiSkillsLibraryFind(req)
  }
  if (method === 'DELETE' && url.pathname.startsWith('/api/skills/library/')) {
    return handleApiSkillsLibraryRemove(req, url)
  }
  if (method === 'PUT' && /^\/api\/skills\/[^/]+\/enabled$/.test(url.pathname)) {
    if (!req.headers.get('x-orchestos-project-id'))
      return errorResponse('Project header is required', 400)
    return withDashboardProject(req, (project) => handleApiSkillEnabled(req, url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'PUT' && /^\/api\/skills\/[^/]+\/phases$/.test(url.pathname)) {
    if (!req.headers.get('x-orchestos-project-id'))
      return errorResponse('Project header is required', 400)
    return withDashboardProject(req, (project) => handleApiSkillPhases(req, url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname === '/api/skills') {
    return withDashboardProject(req, (project) => handleApiSkillsList(project.root, project.id), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname === '/api/skills/registry') {
    return handleApiSkillsRegistryList()
  }
  if (method === 'POST' && url.pathname.match(/^\/api\/skills\/registry\/([^/]+)\/import$/)) {
    return withDashboardProject(
      req,
      (project) => handleApiSkillsRegistryImport(req, url, project.root),
      { requireProject: true },
    )
  }
  if (method === 'GET' && url.pathname === '/api/skills/pro') {
    return withDashboardProject(req, (project) => handleApiSkillsProList(project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname.match(/^\/api\/skills\/([^/]+)$/)) {
    return withDashboardProject(req, (project) => handleApiSkillsGet(url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname.match(/^\/api\/skills\/([^/]+)\/export$/)) {
    return withDashboardProject(req, (project) => handleApiSkillsExport(url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname === '/api/skills') {
    return withDashboardProject(req, (project) => handleApiSkillsCreate(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'PUT' && url.pathname.match(/^\/api\/skills\/([^/]+)$/)) {
    return withDashboardProject(req, (project) => handleApiSkillsUpdate(req, url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'DELETE' && url.pathname.match(/^\/api\/skills\/([^/]+)$/)) {
    return withDashboardProject(req, (project) => handleApiSkillsDelete(req, url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname.match(/^\/api\/skills\/([^/]+)\/build$/)) {
    return withDashboardProject(req, (project) => handleApiSkillsBuild(url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname === '/api/skills/curate') {
    return withDashboardProject(req, (project) => handleApiSkillsCurate(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname === '/api/skills/import') {
    return withDashboardProject(req, (project) => handleApiSkillsImport(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname.match(/^\/api\/skills\/pro\/([^/]+)\/import$/)) {
    return withDashboardProject(req, (project) => handleApiSkillsProImport(url, project.root), {
      requireProject: true,
    })
  }

  if (
    url.pathname === '/api/dev-processes' ||
    url.pathname === '/api/dev-processes/all' ||
    url.pathname === '/api/dev-processes/command' ||
    url.pathname === '/api/dev-processes/owner' ||
    url.pathname === '/api/local-sites' ||
    /^\/api\/dev-processes\/[^/]+\/(stop|restart)$/.test(url.pathname)
  ) {
    try {
      if (url.pathname === '/api/dev-processes/all') {
        if (method !== 'GET') return errorResponse('Method not allowed', 405)
        return Response.json(listAllDevServers())
      }
      const scope = requestScope(req)
      if (scope.kind === 'none' || !scope.id) return errorResponse('project required', 400)
      if (url.pathname === '/api/dev-processes/owner') {
        if (method !== 'GET') return errorResponse('Method not allowed', 405)
        const port = Number(url.searchParams.get('port')) || undefined
        return Response.json(devPortOwner(scope.id, port))
      }
      if (url.pathname === '/api/local-sites') {
        if (method !== 'GET') return errorResponse('Method not allowed', 405)
        const projects = attemptProjects().map((row) => ({
          id: row.id,
          name: row.display_name || basename(row.path),
          root: row.path,
        }))
        const devServers = listAllDevServers().flatMap(({ project, url, port }) =>
          url && port ? [{ project, url, port }] : [],
        )
        return Response.json(await localSites(scope.id, { projects, devServers }))
      }
      if (url.pathname === '/api/dev-processes/command') {
        if (method !== 'GET') return errorResponse('Method not allowed', 405)
        const candidates = projectServerCandidates(scope.root)
        return Response.json({ command: candidates[0]?.command ?? null, candidates })
      }
      if (url.pathname === '/api/dev-processes') {
        if (method === 'GET') return Response.json(listDevProcesses(scope.id))
        if (method === 'POST') {
          const parsed = await readBody(
            z
              .object({
                command: z.string().max(500).trim().min(1),
                origin: z.enum(['preview', 'agent']).optional(),
              })
              .strict(),
            req,
          )
          if (!parsed.ok) return badRequest(parsed.error)
          const result = await startDevProcess(
            scope.id,
            scope.root,
            { command: parsed.data.command },
            parsed.data.origin,
          )
          return new Response(
            parsed.data.origin === 'agent' ? await describeDevStart(result) : result.text,
          )
        }
      } else if (method === 'POST') {
        const entry = getDevProcess(scope.id, url.pathname.split('/')[3] ?? '')
        if (!entry) return errorResponse('Process not found', 404)
        if (url.pathname.endsWith('/stop')) {
          const { portFree } = await stopDevProcess(entry)
          return Response.json({ ...devProcessInfo(entry), portFree })
        }
        await restartDevProcess(entry)
        return Response.json(devProcessInfo(entry))
      }
      return errorResponse('Method not allowed', 405)
    } catch (error) {
      if (error instanceof DashboardProjectError) return errorResponse(error.message, error.status)
      return errorResponse(error instanceof Error ? error.message : String(error), 400)
    }
  }
  const previewProxyMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/preview-proxy$/)
  if (method === 'GET' && previewProxyMatch)
    return handleApiPreviewProxy(req, decodeURIComponent(previewProxyMatch[1] ?? ''))
  const previewUrlMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/preview-url$/)
  if ((method === 'GET' || method === 'PUT') && previewUrlMatch)
    return handleApiPreviewUrl(req, decodeURIComponent(previewUrlMatch[1] ?? ''))
  const previewCaptureMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/preview-capture$/)
  if (method === 'POST' && previewCaptureMatch)
    return handleApiPreviewCapture(req, decodeURIComponent(previewCaptureMatch[1] ?? ''))
  const previewShotMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/previews\/([^/]+)$/)
  if (method === 'GET' && previewShotMatch)
    return handleApiPreviewShot(
      decodeURIComponent(previewShotMatch[1] ?? ''),
      decodeURIComponent(previewShotMatch[2] ?? ''),
    )

  if (method === 'GET' && url.pathname === '/api/projects') {
    return handleApiProjects()
  }
  if (method === 'POST' && url.pathname.match(/^\/api\/projects\/[^/]+\/git-init$/))
    return handleApiProjectGitInit(url)
  if (method === 'PATCH' && url.pathname.match(/^\/api\/projects\/[^/]+$/))
    return handleApiProjectPatch(req, url)
  if (method === 'GET' && url.pathname.match(/^\/api\/projects\/[^/]+\/branches$/))
    return handleApiProjectBranches(url)
  if (method === 'POST' && url.pathname.match(/^\/api\/projects\/[^/]+\/purge$/)) {
    return handleApiProjectPurge(url)
  }
  if (method === 'DELETE' && url.pathname.match(/^\/api\/projects\/[^/]+$/)) {
    return handleApiProjectDelete(url)
  }
  if (method === 'POST' && url.pathname === '/api/projects/choose') {
    return handleApiProjectChoose()
  }
  if (method === 'POST' && url.pathname === '/api/projects/clone') return handleApiProjectClone(req)
  if ((method === 'GET' || method === 'POST') && url.pathname === '/api/projects/clone-location')
    return handleApiProjectCloneLocation(method === 'POST')
  if (method === 'GET' && url.pathname === '/api/project/context') {
    return withDashboardProject(req, (project) => handleApiProjectContextGet(project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname === '/api/project/git') {
    return withDashboardProject(req, (project) => handleApiProjectGit(project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname === '/api/project/context') {
    return withDashboardProject(
      req,
      (project) => handleApiProjectContextCreate(req, project.root),
      {
        requireProject: true,
      },
    )
  }
  if (method === 'POST' && url.pathname === '/api/project/detect') {
    return withDashboardProject(req, (project) => handleApiProjectDetect(project.root, req), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname === '/api/natural') {
    return withDashboardProject(req, (project) => handleApiNatural(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname === '/api/chat/models') {
    return handleApiChatModels()
  }
  if (method === 'GET' && url.pathname === '/api/chat/default-agent') {
    return handleApiChatDefaultAgent()
  }
  if (method === 'GET' && url.pathname === '/api/chat/cli-commands') {
    return handleApiChatCliCommands(req)
  }
  if (method === 'GET' && url.pathname === '/api/chat/cli-models') {
    return handleApiChatCliModels()
  }
  if (method === 'GET' && url.pathname === '/api/models/catalog') {
    return handleApiModelCatalog()
  }
  if (method === 'POST' && /^\/api\/chat\/sessions\/[^/]+\/cli-command$/.test(url.pathname)) {
    return handleApiChatSessionCliCommand(req, url)
  }
  if (method === 'GET' && url.pathname === '/api/chat/sessions') {
    return handleApiChatSessionsList(req)
  }
  if (method === 'GET' && url.pathname === '/api/chat/activity') {
    return handleApiChatActivity()
  }
  if (
    url.pathname.match(/^\/api\/chat\/session-messages\/[^/]+\/(approve|discard)$/) &&
    req.method === 'POST'
  ) {
    return handleApiSessionMessageDecision(url)
  }
  if (method === 'GET' && /^\/api\/chat\/sessions\/[^/]+\/files$/.test(url.pathname)) {
    return handleApiChatDocument(url)
  }
  if (
    method === 'POST' &&
    url.pathname.match(/^\/api\/chat\/sessions\/[^/]+\/(archive|restore)$/)
  ) {
    return handleApiChatSessionArchive(url, url.pathname.endsWith('/restore'))
  }
  if (method === 'POST' && url.pathname === '/api/chat/sessions') {
    return handleApiChatSessionsCreate(req)
  }
  if (method === 'POST' && /^\/api\/chat\/sessions\/[^/]+\/rewind$/.test(url.pathname)) {
    return handleApiChatSessionRewind(req, url)
  }
  if (method === 'GET' && /^\/api\/chat\/sessions\/[^/]+\/changes$/.test(url.pathname)) {
    return handleApiChatSessionChanges(req, url)
  }
  if (method === 'POST' && /^\/api\/chat\/sessions\/[^/]+\/(undo|redo)$/.test(url.pathname)) {
    return handleApiChatSessionRestoreChanges(req, url)
  }
  if (method === 'GET' && url.pathname.match(/^\/api\/chat\/sessions\/[^/]+\/messages$/)) {
    return handleApiChatSessionMessages(url)
  }
  if (method === 'GET' && url.pathname.match(/^\/api\/chat\/sessions\/[^/]+\/timeline$/)) {
    return handleApiChatSessionTimeline(url)
  }
  if (method === 'GET' && url.pathname.match(/^\/api\/chat\/sessions\/[^/]+\/context$/)) {
    return handleApiChatSessionContext(url)
  }
  if (method === 'GET' && url.pathname.match(/^\/api\/chat\/sessions\/[^/]+\/console$/)) {
    return handleApiChatSessionConsole(url)
  }
  if (method === 'POST' && url.pathname.match(/^\/api\/chat\/sessions\/[^/]+\/stop$/)) {
    return handleApiChatSessionStop(req, url)
  }
  if (method === 'POST' && url.pathname.match(/^\/api\/chat\/sessions\/[^/]+\/exec$/)) {
    return handleApiChatSessionExec(req, url)
  }
  if (method === 'GET' && url.pathname.match(/^\/api\/chat\/sessions\/[^/]+\/turn-status$/)) {
    return handleApiChatSessionTurnStatus(url)
  }
  if (method === 'PATCH' && url.pathname.match(/^\/api\/chat\/sessions\/[^/]+$/)) {
    return handleApiChatSessionPatch(req, url)
  }
  if (method === 'DELETE' && url.pathname.match(/^\/api\/chat\/sessions\/[^/]+$/)) {
    return handleApiChatSessionDelete(url)
  }
  if (method === 'POST' && url.pathname === '/api/chat/upload') {
    return handleApiChatUpload(req)
  }
  if (method === 'POST' && url.pathname === '/api/chat') {
    return handleApiChat(req)
  }
  if (method === 'POST' && url.pathname === '/api/chat/task-bar-click') {
    return handleApiChatTaskBarClick()
  }
  if (method === 'GET' && url.pathname === '/api/chat/task-bar-events') {
    return handleApiChatTaskBarEvents()
  }
  if (method === 'GET' && url.pathname === '/api/specs') {
    return withDashboardProject(req, (project) => handleApiSpecs(project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname === '/api/specs/draft') {
    return withDashboardProject(req, (project) => handleApiSpecsDraft(req, project.root), {
      requireProject: true,
    })
  }
  // v0.12 Bloque A — DEBE ir antes del /^\/api\/specs\/[^/]+$/ genérico de abajo
  // (handleApiSpecsCreate): sin id con slash, ese regex también matchea
  // "/api/specs/bulk-delete" y se comería esta ruta.
  if (method === 'POST' && url.pathname === '/api/specs/bulk-delete') {
    return withDashboardProject(req, (project) => handleApiSpecsBulkDelete(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && /^\/api\/specs\/[^/]+$/.test(url.pathname)) {
    return withDashboardProject(req, (project) => handleApiSpecsCreate(req, project.root), {
      requireProject: true,
    })
  }
  // AA.4 (IDEAS #6) — ruta propia junto al resto de approve/lint/archive.
  if (method === 'POST' && url.pathname.endsWith('/approve-design')) {
    return withDashboardProject(req, (project) => handleApiSpecsApproveDesign(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname.endsWith('/approve')) {
    return withDashboardProject(req, (project) => handleApiSpecsApprove(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname.endsWith('/lint')) {
    return withDashboardProject(req, (project) => handleApiSpecsLint(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname.endsWith('/archive')) {
    return withDashboardProject(req, (project) => handleApiSpecsArchive(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'DELETE' && /^\/api\/specs\/[^/]+$/.test(url.pathname)) {
    return withDashboardProject(req, (project) => handleApiSpecsDelete(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname === '/api/memory/conflicts') {
    return withDashboardProject(req, (project) => handleApiMemoryConflicts(url, project.id))
  }
  if (method === 'POST' && url.pathname.match(/^\/api\/memory\/conflicts\/([^/]+)\/resolve$/)) {
    return withDashboardProject(req, (project) =>
      handleApiMemoryConflictResolve(url, req, project.id),
    )
  }
  if (method === 'GET' && url.pathname === '/api/memory') {
    return withDashboardProject(req, (project) => handleApiMemory(url, project.id))
  }
  if (method === 'DELETE' && url.pathname.match(/^\/api\/memory\/[^/]+$/)) {
    return withDashboardProject(req, (project) => handleApiMemoryDelete(url, project.id))
  }
  if (method === 'POST' && url.pathname === '/api/memory/bulk-delete') {
    return withDashboardProject(req, (project) => handleApiMemoryBulkDelete(req, project.id))
  }
  if (method === 'GET' && url.pathname === '/api/settings') {
    // Lecturas globales/diagnóstico: sin proyecto registrado siguen respondiendo (onboarding, ui-gates).
    return withDashboardProject(req, (project) => handleApiSettingsGet(project.root))
  }
  if (method === 'GET' && url.pathname === '/api/setup') {
    return withDashboardProject(req, (project) => handleApiSetup(project.root))
  }
  if (method === 'GET' && url.pathname === '/api/health') {
    return withDashboardProject(req, (project) =>
      handleApiHealth(project.root, undefined, project.id),
    )
  }
  if (
    method === 'GET' &&
    (url.pathname === '/api/dashboard/build' || url.pathname === '/api/dashboard-build')
  ) {
    const language = url.searchParams.get('language') === 'es' ? 'es' : 'en'
    return dashboardBuild
      ? dashboardBuild.get(language)
      : errorResponse('Dashboard not started', 503)
  }
  if (method === 'POST' && url.pathname === '/api/dashboard/update') {
    const language = url.searchParams.get('language') === 'es' ? 'es' : 'en'
    return dashboardBuild
      ? dashboardBuild.post(language)
      : errorResponse('Dashboard not started', 503)
  }
  if (method === 'GET' && url.pathname === '/api/providers/local') {
    return handleApiProvidersLocal()
  }
  if (method === 'POST' && url.pathname === '/api/setup/api-key') {
    return await handleApiSetupApiKey(req)
  }
  if (method === 'POST' && url.pathname === '/api/settings') {
    return handleApiSettingsPost(req)
  }
  if (method === 'POST' && url.pathname === '/api/system/browser/install') {
    return handleApiBrowserInstall()
  }
  if (method === 'GET' && url.pathname === '/api/dictation') return handleApiDictationGet()
  if (method === 'POST' && url.pathname === '/api/dictation') return handleApiDictationPost(req)
  if (method === 'POST' && url.pathname === '/api/dictation/prepare')
    return handleApiDictationPrepare(req)
  if (method === 'POST' && url.pathname === '/api/dictation/install') {
    return handleApiDictationInstall()
  }
  if (method === 'POST' && url.pathname === '/api/system/reset') {
    return withDashboardProject(
      req,
      (project) => handleApiSystemReset(req, project.root, project.id),
      { requireProject: true },
    )
  }
  if (method === 'GET' && url.pathname === '/api/system/engines/external/availability') {
    return handleApiSystemEnginesExternalAvailability()
  }
  if (method === 'GET' && url.pathname === '/api/system/executor-modes') {
    return withDashboardProject(req, (project) => handleApiSystemExecutorModes(project.root))
  }
  if (method === 'GET' && url.pathname === '/api/config') {
    if (isGeneralScopeRequest(req)) return handleApiConfigGet(null)
    // Legacy cwd fallback remains only for unscoped config reads.
    return withDashboardProject(req, (project) => handleApiConfigGet(project.root))
  }
  if (method === 'GET' && url.pathname === '/api/cli-updates') return handleApiCliUpdates(url)
  if (method === 'GET' && url.pathname === '/api/providers') {
    return withDashboardProject(req, (project) => handleApiProviders(url, project.root))
  }
  if (method === 'POST' && /^\/api\/providers\/[^/]+\/update$/.test(url.pathname)) {
    return handleApiProviderUpdate(url.pathname.split('/')[3] ?? '')
  }
  if (method === 'GET' && url.pathname === '/api/clis') {
    return handleApiClisGet()
  }
  if (method === 'PUT' && url.pathname === '/api/clis') {
    return withDashboardProject(req, (project) => handleApiClisSet(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'POST' && url.pathname === '/api/config/init') {
    return withDashboardProject(req, (project) => handleApiConfigInit(project.root), {
      requireProject: true,
    })
  }
  if (method === 'PUT' && url.pathname === '/api/config') {
    return withDashboardProject(req, (project) => handleApiConfigSet(req, project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname === '/api/git/changes') {
    return withDashboardProject(req, (project) => handleApiGitChanges(project.root, url), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname === '/api/git/diff') {
    return withDashboardProject(req, (project) => handleApiGitDiff(url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname === '/api/explorer/search') {
    return withDashboardProject(req, (project) => handleApiExplorerSearch(url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname === '/api/explorer/tree') {
    return withDashboardProject(req, (project) => handleApiExplorerTree(url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'GET' && url.pathname === '/api/explorer/file') {
    return withDashboardProject(req, (project) => handleApiExplorerFile(url, project.root), {
      requireProject: true,
    })
  }
  if (method === 'PUT' && url.pathname === '/api/explorer/file') {
    return withDashboardProject(req, (project) => handleApiExplorerWrite(req, project.root), {
      requireProject: true,
    })
  }

  if (method === 'GET') {
    return serveStatic(url.pathname)
  }

  return errorResponse('Method not allowed', 405)
}

type TerminalSocketData = {
  cwd: string
  cols: number
  rows: number
  kind: 'opencode' | 'shell' | 'process' | 'preview-live'
  project?: string
  processId?: string
  live?: { session: string; role: LiveRole }
}

/** El visor es la página (Origin propio); la fuente es un proceso (sin Origin, token en cabecera). */
function previewLiveUpgrade(req: Request, port: number): TerminalSocketData | Response {
  if (req.method !== 'GET') return errorResponse('Method not allowed', 405)
  const url = new URL(req.url)
  const role = url.searchParams.get('role')
  if (role !== 'source' && role !== 'viewer') return errorResponse('Unknown live role', 400)
  const origin = req.headers.get('origin')
  const allowed =
    role === 'viewer'
      ? !!origin && isSameOrigin(req, port)
      : !origin && !!req.headers.get('x-orchestos-token')
  if (!allowed) return errorResponse('Forbidden', 403)
  const project = req.headers.get('x-orchestos-project-id') ?? url.searchParams.get('project') ?? ''
  const session = url.searchParams.get('session') ?? ''
  if (!project || getChatSession(session)?.project_id !== project)
    return errorResponse('Chat session not found', 404)
  return {
    cwd: '',
    cols: 0,
    rows: 0,
    kind: 'preview-live',
    project,
    live: { session, role },
  }
}

function hasActiveTaskRuns(): boolean {
  try {
    return listTaskRunWatch().some(({ pid }) => {
      try {
        process.kill(pid, 0)
        return true
      } catch (error) {
        return (error as NodeJS.ErrnoException).code !== 'ESRCH'
      }
    })
  } catch {
    return true
  }
}

export function startServer(
  port = DEFAULT_PORT,
  terminalCommand?: string[],
): { server: any; url: string; checkForDashboardUpdates: () => void } {
  applyCliSearchPath()
  const { packageRoot } = resolveDashboardPaths(new URL('../cli.ts', import.meta.url).href)
  const dashboardBuild = createDashboardBuildHandler(packageRoot, {
    hasActiveChatTurns,
    hasActiveTaskRuns,
    launchRestart: () => launchDashboardRestart(packageRoot, server.port ?? port),
    shutdown: () => shutdownForUpdate(() => cleanUp(false)),
  })
  const dashboardToken = loadOrCreateDashboardToken()
  const terminalSessions = new WeakMap<object, ReturnType<typeof createTerminalSession>>()
  const processSubscriptions = new WeakMap<object, () => void>()
  const previewLive = new PreviewLiveRegistry()
  const server = Bun.serve<TerminalSocketData>({
    port,
    hostname: '127.0.0.1',
    // Default idle timeout (10s) is too short for routes that call an LLM with
    // retries (curator, registry import normalization) or fetch external
    // registries before normalizing — those can legitimately take 15-30s.
    // Without this, Bun kills the connection before the response is delivered
    // even though the handler keeps running and completes the work server-side.
    idleTimeout: 60,
    fetch: async (req, server) => {
      const denied = guardRequest(req, server.port ?? port, dashboardToken)
      if (denied) return denied
      const url = new URL(req.url)
      // A Dev turn that edits can run for minutes without sending bytes (NORTE.2.5).
      if (
        req.method === 'POST' &&
        (/^\/api\/providers\/[^/]+\/update$/.test(url.pathname) ||
          url.pathname === '/api/dashboard/update' ||
          url.pathname === '/api/chat' ||
          url.pathname === '/api/dictation' ||
          url.pathname === '/api/dictation/prepare' ||
          url.pathname === '/api/verification' ||
          url.pathname === '/api/check-result')
      )
        server.timeout(req, 0)
      if (url.pathname === '/api/preview-live') {
        const live = previewLiveUpgrade(req, server.port ?? port)
        if (live instanceof Response) return live
        return server.upgrade(req, { data: live })
          ? undefined
          : errorResponse('WebSocket upgrade failed', 400)
      }
      if (url.pathname !== '/api/terminal')
        return withUiBundleWarning(
          await withPageToken(
            withApiNoStore(await route(req, server.port ?? port, dashboardBuild), url.pathname),
            dashboardToken,
          ),
          uiBundleWarning(),
        )
      if (req.method !== 'GET') return errorResponse('Method not allowed', 405)
      const origin = req.headers.get('origin')
      if (!origin || !isSameOrigin(req, server.port ?? port)) return errorResponse('Forbidden', 403)
      const kind = url.searchParams.get('kind') ?? 'opencode'
      if (kind !== 'opencode' && kind !== 'shell' && kind !== 'process')
        return errorResponse('Unknown terminal kind', 400)
      try {
        const scope = requestScope(req)
        if (scope.kind === 'none') return errorResponse('project required', 400)
        const project = scope
        if (
          kind === 'process' &&
          (!project.id || !getDevProcess(project.id, url.searchParams.get('id') ?? ''))
        )
          return errorResponse('Process not found', 404)
        const cols = Number(url.searchParams.get('cols') ?? 80)
        const rows = Number(url.searchParams.get('rows') ?? 24)
        const upgraded = server.upgrade(req, {
          data: {
            cwd: project.root,
            cols,
            rows,
            kind,
            project: project.id ?? undefined,
            processId: url.searchParams.get('id') ?? undefined,
          },
        })
        return upgraded ? undefined : errorResponse('WebSocket upgrade failed', 400)
      } catch (error) {
        if (error instanceof DashboardProjectError)
          return errorResponse(error.message, error.status)
        return errorResponse(error instanceof Error ? error.message : String(error), 500)
      }
    },
    websocket: {
      open(ws) {
        if (ws.data.live) {
          previewLive.join(ws.data.project ?? '', ws.data.live.session, ws.data.live.role, ws)
          return
        }
        try {
          if (ws.data.kind === 'process') {
            const entry = getDevProcess(ws.data.project ?? '', ws.data.processId ?? '')
            if (!entry) {
              ws.close(1008)
              return
            }
            processSubscriptions.set(
              ws,
              subscribeDevProcess(entry, (event) => {
                ws.send(event instanceof Uint8Array ? event : JSON.stringify(event))
              }),
            )
            return
          }
          const session = createTerminalSession({
            cwd: ws.data.cwd,
            cols: ws.data.cols,
            rows: ws.data.rows,
            command:
              terminalCommand ?? (ws.data.kind === 'shell' ? resolveShellCommand() : undefined),
            onData: (data) => ws.send(data),
            onExit: (code, { binaryChanged }) => {
              ws.send(JSON.stringify({ type: 'exit', code, binaryChanged }))
              ws.close(1000)
            },
          })
          terminalSessions.set(ws, session)
        } catch (error) {
          ws.send(
            JSON.stringify({
              type: 'error',
              message: error instanceof Error ? error.message : String(error),
            }),
          )
          ws.close(1011)
        }
      },
      message(ws, message) {
        if (ws.data.live) {
          previewLive.publish(ws.data.project ?? '', ws.data.live.session, ws, message)
          return
        }
        if (typeof message !== 'string') return
        let payload: unknown
        try {
          payload = JSON.parse(message)
        } catch {
          return
        }
        const session =
          ws.data.kind === 'process'
            ? getDevProcess(ws.data.project ?? '', ws.data.processId ?? '')?.session
            : terminalSessions.get(ws)
        if (!session || !payload || typeof payload !== 'object') return
        const control = payload as {
          type?: unknown
          data?: unknown
          cols?: unknown
          rows?: unknown
        }
        if (control.type === 'input' && typeof control.data === 'string')
          session.write(control.data)
        if (
          control.type === 'resize' &&
          typeof control.cols === 'number' &&
          typeof control.rows === 'number'
        ) {
          session.resize(control.cols, control.rows)
        }
      },
      close(ws) {
        if (ws.data.live) previewLive.leave(ws.data.project ?? '', ws.data.live.session, ws)
        processSubscriptions.get(ws)?.()
        processSubscriptions.delete(ws)
        void terminalSessions.get(ws)?.close()
        terminalSessions.delete(ws)
      },
    },
  })
  const storageRetention = startStorageRetention()
  const stop = server.stop.bind(server)
  // R.8.4 — cierra los reportes de runs que el reinicio anterior dejó a medias.
  const stopFollowups = startChatFollowups(handleApiChat, server.port ?? port)
  let taskRunReconcile: { stop(): void } | null = null
  try {
    reconcileChatTurns()
    taskRunReconcile = reconcileTaskRuns({ drainFollowups: scheduleChatFollowups })
  } catch (error) {
    console.error('[dashboard] Could not reconcile task runs', error)
  }
  for (const project of attemptProjects()) {
    try {
      pruneAttempts(project.path, {
        finishedAt: (taskId) => {
          const latest = attemptRuns(taskId, project.id)[0]
          return latest ? Date.parse(latest.created_at) : undefined
        },
      })
    } catch (error) {
      console.error(`[dashboard] Could not prune attempts for ${project.path}`, error)
    }
  }
  let stopped = false
  let childrenStopped = Promise.resolve()
  let uninstallSignals = () => {}
  const stopWithCodex = (...args: any[]) => {
    if (!stopped) {
      stopped = true
      stopFollowups()
      taskRunReconcile?.stop()
      storageRetention.stop()
      uninstallSignals()
      interruptActiveChatTurns()
      const codexStopped = stopCodexAppServers()
      killAllTrees()
      childrenStopped = Promise.all([
        codexStopped,
        stopTerminalSessions(),
        stopDevProcesses(),
        stopPreviewProxies(),
      ]).then(() => {})
    }
    return stop(...args)
  }
  server.stop = stopWithCodex
  async function cleanUp(closeActiveConnections: boolean) {
    await Promise.all([server.stop(closeActiveConnections), childrenStopped])
  }
  uninstallSignals = installShutdownSignals(() => cleanUp(true))
  void restoreDevServers().catch((error) =>
    console.error('[dashboard] Could not restore dev servers', error),
  )
  const url = `http://localhost:${server.port}`
  console.log(`[dashboard] Server running at ${url}`)
  return { server, url, checkForDashboardUpdates: () => void dashboardBuild.start() }
}

if (import.meta.main) {
  // Arrancado directo (sin `orchestos dashboard`) también migra: si no, un turno de chat falla por columna inexistente.
  const { runMigrations } = await import('../db/migrate.ts')
  runMigrations()
  const port = parseInt(process.env.PORT ?? String(DEFAULT_PORT), 10)
  const { packageRoot } = resolveDashboardPaths(new URL('../cli.ts', import.meta.url).href)
  ensureFreshUiBundle(packageRoot)
  startServer(port).checkForDashboardUpdates()
}
