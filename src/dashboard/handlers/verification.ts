import { readBody, z } from '../../boundary/index.ts'
import { getChatSession } from '../../db/chat-sessions.ts'
import { getTurn } from '../../db/chat-turns.ts'
import {
  runVerification,
  VERIFICATION_CHECKS,
  VerificationDenied,
  type VerificationOptions,
} from '../../run/verification.ts'
import { errorResponse } from '../http.ts'

export type GrantedTool = 'verify_project' | 'check_result'

export interface Grant {
  tool: GrantedTool
  /** `check_result`: modo con el que cada comando pide permiso antes de ejecutarse. */
  approval?: 'auto-edit'
  projectId: string
  root: string
  turnId: string
  signal: AbortSignal
  running: boolean
}

// Solo un turno con permiso de edición lo crea: la autorización nunca viaja en la llamada del modelo.
const grants = new Map<string, Grant>()
const REVALIDATE_MS = 500

export function grantVerification(input: {
  sessionId: string
  projectId: string
  root: string
  turnId: string
  signal: AbortSignal
  tool?: GrantedTool
  approval?: 'auto-edit'
}): () => void {
  const ended = new AbortController()
  const grant: Grant = {
    tool: input.tool ?? 'verify_project',
    ...(input.approval ? { approval: input.approval } : {}),
    projectId: input.projectId,
    root: input.root,
    turnId: input.turnId,
    signal: AbortSignal.any([input.signal, ended.signal]),
    running: false,
  }
  grants.set(input.sessionId, grant)
  return () => {
    ended.abort()
    if (grants.get(input.sessionId) === grant) grants.delete(input.sessionId)
  }
}

export function offersVerification(turn: {
  sessionMode: string | undefined
  canEdit: boolean
  cliAdapter: boolean
  previewOffered: boolean
  turnId: string | null | undefined
}): boolean {
  return (
    turn.sessionMode === 'code' &&
    turn.canEdit &&
    turn.cliAdapter &&
    turn.previewOffered &&
    !!turn.turnId
  )
}

export function offersCheckResult(turn: {
  canEdit: boolean
  cliAdapter: boolean
  previewOffered: boolean
  turnId: string | null | undefined
  isCut: boolean
  commandNetwork: boolean
}): boolean {
  // La prueba corre fuera del sandbox del motor: exige que el turno ya pueda usar la red.
  return (
    turn.canEdit &&
    turn.cliAdapter &&
    turn.previewOffered &&
    !!turn.turnId &&
    !turn.isCut &&
    turn.commandNetwork
  )
}

function revoked(
  grant: Grant | undefined,
  sessionId: string,
  project: VerificationProject,
): string {
  if (!grant) return 'no active turn with permission to run code'
  const turn = getTurn(grant.turnId)
  // Sin vencimiento válido no hay dueño vivo, igual que en `chat-turns.ts`.
  const expiresAt = Date.parse(turn?.owner_expires_at ?? '')
  const expired = !(expiresAt > Date.now())
  if (grant.signal.aborted || turn?.status !== 'pending' || expired) return 'the turn has ended'
  const session = getChatSession(sessionId)
  if (grant.tool === 'verify_project' && session?.mode !== 'code')
    return 'the session is not in Dev'
  if (
    grant.projectId !== project.id ||
    session?.project_id !== project.id ||
    grant.root !== project.root
  )
    return 'the session belongs to another project'
  return ''
}

interface VerificationProject {
  id: string | null
  root: string
}

/** La concesión del turno, una ejecución a la vez, cortada en cuanto el turno deja de autorizarla. */
export function claimGrant(
  tool: GrantedTool,
  sessionId: string,
  project: VerificationProject,
  requestSignal: AbortSignal,
):
  | { ok: false; reason: string }
  | {
      ok: true
      grant: Grant
      signal: AbortSignal
      revoked: () => string
      release: () => void
    } {
  const grant = grants.get(sessionId)
  const reason =
    revoked(grant, sessionId, project) ||
    (grant?.tool !== tool ? 'this turn does not offer that tool' : '') ||
    (grant?.running ? 'a verification is already running' : '')
  if (!grant || reason) return { ok: false, reason }
  grant.running = true
  // La autorización se revalida durante la ejecución: un cambio a Chat o un turno vencido la cortan.
  const lost = new AbortController()
  const watch = setInterval(() => {
    if (revoked(grant, sessionId, project)) lost.abort()
  }, REVALIDATE_MS)
  return {
    ok: true,
    grant,
    signal: AbortSignal.any([grant.signal, requestSignal, lost.signal]),
    revoked: () => revoked(grant, sessionId, project),
    release: () => {
      clearInterval(watch)
      grant.running = false
    },
  }
}

export async function handleApiVerification(
  req: Request,
  project: VerificationProject,
  options: Omit<VerificationOptions, 'signal'> = {},
): Promise<Response> {
  const body = await readBody(
    z.object({ check: z.enum(VERIFICATION_CHECKS), sessionId: z.string().min(1) }).strict(),
    req,
  )
  if (!body.ok) return errorResponse(body.error, 400)
  const { check, sessionId } = body.data
  const claim = claimGrant('verify_project', sessionId, project, req.signal)
  if (!claim.ok) return errorResponse(`Verification denied: ${claim.reason}`, 403)
  try {
    const result = await runVerification(claim.grant.root, check, {
      ...options,
      signal: claim.signal,
    })
    const after = claim.revoked()
    if (after) return errorResponse(`Verification denied: ${after}`, 403)
    const status = result.timedOut
      ? 'timed out'
      : result.cancelled
        ? 'cancelled'
        : `exited with code ${result.exitCode}`
    const passed = result.exitCode === 0 && !result.timedOut && !result.cancelled
    return new Response(`\`${result.command}\` ${status}\n${result.output}`, {
      headers: { 'x-check-passed': passed ? '1' : '0' },
    })
  } catch (error) {
    const after = claim.revoked()
    if (after) return errorResponse(`Verification denied: ${after}`, 403)
    if (error instanceof VerificationDenied)
      return errorResponse(`Verification denied: ${error.message}`, 422)
    return errorResponse(
      `Verification failed: ${error instanceof Error ? error.message : String(error)}`,
      500,
    )
  } finally {
    claim.release()
  }
}
