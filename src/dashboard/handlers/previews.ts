import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { readBody, z } from '../../boundary/index.ts'
import { getProjectById } from '../../db/projects.ts'
import { getRun } from '../../db/runs.ts'
import { captureSnapshot, type SnapshotCapture } from '../../preview/capture.ts'
import { localPreviewUrl, urlPort } from '../../preview/local-url.ts'
import { previewDir, validPreviewShotName } from '../../preview/paths.ts'
import { isProjectPreviewProxy, projectPreviewProxy } from '../../preview/proxy.ts'
import { recordedVerifyShots, verifyShotFile } from '../../verify/shots.ts'
import { devPortOwner } from '../dev-processes.ts'
import { errorResponse, jsonResponse } from '../http.ts'

export async function handleApiPreviewProxy(req: Request, projectId: string): Promise<Response> {
  const project = getProjectById(projectId)
  if (!project || project.removed_at) return errorResponse('Project not found', 404)
  const raw = new URL(req.url).searchParams.get('target') ?? ''
  const target = localPreviewUrl(raw)
  if (target) return jsonResponse({ url: await projectPreviewProxy(projectId, target) })
  let external: URL
  try {
    external = new URL(raw.trim())
  } catch {
    return errorResponse('target must be an HTTP URL', 400)
  }
  if (external.protocol !== 'http:' && external.protocol !== 'https:')
    return errorResponse('target must be an HTTP URL', 400)
  let final: string
  try {
    // The proxy serves one upstream origin, so a cross-origin redirect (google.com → www) is resolved first.
    const response = await fetch(external, {
      redirect: 'follow',
      method: 'GET',
      signal: AbortSignal.timeout(10_000),
    })
    await response.body?.cancel()
    final = response.url || external.href
  } catch {
    const response = errorResponse('unreachable', 502)
    response.headers.set('x-orchestos-preview-unavailable', '1')
    return response
  }
  return jsonResponse({
    url: await projectPreviewProxy(projectId, final, { external: true }),
    target: final,
  })
}

export async function handleApiPreviewUrl(req: Request, projectId: string): Promise<Response> {
  const project = getProjectById(projectId)
  if (!project || project.removed_at) return errorResponse('Project not found', 404)
  const dir = previewDir(projectId)
  const path = join(dir, 'url')
  if (req.method === 'GET') {
    try {
      const saved = localPreviewUrl(await readFile(path, 'utf8'))
      const port = saved ? urlPort(saved) : undefined
      // El puerto pasó a otro proyecto: la pestaña Browser tampoco abre lo guardado.
      return devPortOwner(projectId, port).foreign
        ? jsonResponse({ url: null, foreign: saved })
        : jsonResponse({ url: saved })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return jsonResponse({ url: null })
      throw error
    }
  }
  const body = await readBody(z.object({ url: z.string().nullable() }), req)
  if (!body.ok) return errorResponse('url must be a local URL or null', 400)
  const value = body.data.url
  const url = typeof value === 'string' ? localPreviewUrl(value) : null
  if (value !== null && !url) return errorResponse('url must be a local URL or null', 400)
  if (url) {
    await mkdir(dir, { recursive: true })
    await writeFile(path, `${url}\n`)
  } else await rm(path, { force: true })
  return jsonResponse({ url })
}

const pageSnapshot = z.object({
  url: z.string(),
  html: z.string().max(20 * 1024 * 1024),
  width: z.number().int().min(1).max(4_000),
  height: z.number().int().min(1).max(4_000),
  scale: z.number().min(0.5).max(2),
  scroll: z.object({ x: z.number(), y: z.number() }),
})

/** The page with the user's drawing on it, as an image for the agent. */
export async function handleApiPreviewCapture(
  req: Request,
  projectId: string,
  capture: SnapshotCapture = captureSnapshot,
): Promise<Response> {
  const project = getProjectById(projectId)
  if (!project || project.removed_at) return errorResponse('Project not found', 404)
  const body = await readBody(pageSnapshot, req)
  if (!body.ok) return errorResponse('Invalid page snapshot', 400)
  const { url, ...snapshot } = body.data
  // Only an address this dashboard is already showing to the user.
  if (!isProjectPreviewProxy(projectId, url)) return errorResponse('Preview is not open', 409)
  try {
    return new Response(Buffer.from(await capture(url, snapshot)), {
      headers: { 'Content-Type': 'image/png' },
    })
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : String(error), 502)
  }
}

export async function handleApiPreviewShot(projectId: string, name: string): Promise<Response> {
  const project = getProjectById(projectId)
  if (!project || project.removed_at || !validPreviewShotName(name))
    return errorResponse('Preview not found', 404)
  try {
    const bytes = await readFile(join(previewDir(projectId), 'shots', name))
    return new Response(bytes, {
      headers: { 'Content-Type': name.endsWith('.jpg') ? 'image/jpeg' : 'image/png' },
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return errorResponse('Preview not found', 404)
    throw error
  }
}

export async function handleApiVerifyShot(
  runId: string,
  name: string,
  projectId: string | null,
): Promise<Response> {
  const notFound = () => errorResponse('Screenshot not found', 404)
  if (!name.endsWith('.png') || !validPreviewShotName(name)) return notFound()
  const run = getRun(runId)
  if (!run || run.project_id !== projectId) return notFound()
  const path = recordedVerifyShots(run).find((shot) => basename(shot) === name)
  const file = path && verifyShotFile(path)
  if (!file) return notFound()
  try {
    return new Response(await readFile(file), { headers: { 'Content-Type': 'image/png' } })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return notFound()
    throw error
  }
}
