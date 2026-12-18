import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FileChange } from '../run/contract.ts'
import { resolveProjectPath } from '../run/path-policy.ts'
import { flattenPngOnCheckerboard } from './png-flatten.ts'

/**
 * Transparent pixels of a PNG keep their old colours, and image viewers that drop alpha show them (VER.8,
 * Prueba5). The judge looks at a copy drawn over a checkerboard instead. Returns written path → preview path.
 */
export function writeImagePreviews(
  written: readonly FileChange[],
  root: string,
  outDir: string,
): Record<string, string> {
  const previews: Record<string, string> = {}
  for (const file of written) {
    if (!file.binary || !/\.png$/i.test(file.path)) continue
    try {
      const flat = flattenPngOnCheckerboard(
        readFileSync(resolveProjectPath(root, file.path, 'read')),
      )
      if (!flat) continue
      const dir = join(outDir, 'images')
      mkdirSync(dir, { recursive: true })
      const target = join(
        dir,
        `${Object.keys(previews).length + 1}-${file.path.replace(/[^\w.-]+/g, '_')}`,
      )
      writeFileSync(target, flat)
      previews[file.path] = target
    } catch {
      // Without a preview the judge still opens the original file.
    }
  }
  return previews
}
