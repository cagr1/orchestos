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

interface Grant {
  projectId: string
  root: string
  turnId: string
  signal: AbortSignal
  running: boolean
}

// Solo el turno Dev con permiso de edición lo crea: la autorización nunca viaja en la llamada del modelo.
const grants = new Map<string, Grant>()
const REVALIDATE_MS = 500

export function grantVerification(input: {
  sessionId: string
  projectId: string
  root: string
  turnId: string
  signal: AbortSignal
}): () => void {
  const ended = new AbortController()
  const grant: Grant = {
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

function revoked(
  grant: Grant | undefined,
  sessionId: string,
  project: VerificationProject,
): string {
  if (!grant) return 'no active Dev turn with permission to run code'
  const turn = getTurn(grant.turnId)
  // Sin vencimiento válido no hay dueño vivo, igual que en `chat-turns.ts`.
  const expiresAt = Date.parse(turn?.owner_expires_at ?? '')
  const expired = !(expiresAt > Date.now())
  if (grant.signal.aborted || turn?.status !== 'pending' || expired) return 'the turn has ended'
  const session = getChatSession(sessionId)
  if (session?.mode !== 'code') return 'the session is not in Dev'
  if (
    grant.projectId !== project.id ||
    session.project_id !== project.id ||
    grant.root !== project.root
  )
    return 'the session belongs to another project'
  return ''
}

function denial(grant: Grant | undefined, sessionId: string, project: VerificationProject): string {
  const reason = revoked(grant, sessionId, project)
  if (reason) return reason
  return grant?.running ? 'a verification is already running' : ''
}

interface VerificationProject {
  id: string | null
  root: string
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
  const grant = grants.get(sessionId)
  const reason = denial(grant, sessionId, project)
  if (!grant || reason) return errorResponse(`Verification denied: ${reason}`, 403)
  grant.running = true
  // La autorización se revalida durante la ejecución: un cambio a Chat o un turno vencido la cortan.
  const lost = new AbortController()
  const watch = setInterval(() => {
    if (revoked(grant, sessionId, project)) lost.abort()
  }, REVALIDATE_MS)
  try {
    const result = await runVerification(grant.root, check, {
      ...options,
      signal: AbortSignal.any([grant.signal, req.signal, lost.signal]),
    })
    const after = revoked(grant, sessionId, project)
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
    const after = revoked(grant, sessionId, project)
    if (after) return errorResponse(`Verification denied: ${after}`, 403)
    if (error instanceof VerificationDenied)
      return errorResponse(`Verification denied: ${error.message}`, 422)
    return errorResponse(
      `Verification failed: ${error instanceof Error ? error.message : String(error)}`,
      500,
    )
  } finally {
    clearInterval(watch)
    grant.running = false
  }
}
