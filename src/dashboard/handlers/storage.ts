import { readBody, z } from '../../boundary/index.ts'
import { cleanStorage } from '../../storage/clean.ts'
import { readRetention, writeRetention } from '../../storage/retention.ts'
import { CLEANABLE_CATEGORIES, type StorageOptions, scanStorage } from '../../storage/scan.ts'
import { errorResponse, jsonResponse } from '../http.ts'

const ageSchema = z.union([z.literal(7), z.literal(30), z.literal(90)])
const cleanupSchema = z.object({
  categories: z.array(z.string().refine((id) => CLEANABLE_CATEGORIES.has(id))),
  olderThanDays: ageSchema,
})
const retentionSchema = z.object({ days: z.union([z.literal(0), ageSchema]) })

export function handleApiStorage(url: URL, options: StorageOptions = {}): Response {
  const raw = url.searchParams.get('olderThanDays') ?? '30'
  if (!['7', '30', '90'].includes(raw)) return errorResponse('Invalid session age', 400)
  try {
    return jsonResponse({
      ...scanStorage({ ...options, olderThanDays: Number(raw) }).snapshot,
      retentionDays: readRetention(options),
    })
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : 'Storage scan failed', 500)
  }
}
export async function handleApiStorageClean(
  req: Request,
  options: StorageOptions = {},
): Promise<Response> {
  const body = await readBody(cleanupSchema, req)
  if (!body.ok) return errorResponse('Invalid storage cleanup', 400)
  try {
    return jsonResponse(
      cleanStorage(body.data.categories, { ...options, olderThanDays: body.data.olderThanDays }),
    )
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : 'Storage cleanup failed', 500)
  }
}
export async function handleApiStorageRetention(
  req: Request,
  options: StorageOptions = {},
): Promise<Response> {
  const body = await readBody(retentionSchema, req)
  if (!body.ok) return errorResponse('Invalid retention days', 400)
  try {
    writeRetention(body.data.days, options)
    return jsonResponse({ retentionDays: readRetention(options) })
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : 'Retention save failed', 500)
  }
}
