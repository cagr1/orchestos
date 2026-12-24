import { createContext, useContext, useEffect, useState } from 'react'
import { getExplorerTree } from '../../api/explorer'

export interface FileLinks {
  projectId: string
  projectPath?: string
  open: (path: string) => void
}

export const FileLinksContext = createContext<FileLinks | null>(null)

/** Ruta relativa al proyecto que nombra un `code` en línea, sin `:línea`; `null` si no puede serlo. */
export function pathCandidate(text: string, projectPath?: string): string | null {
  let path = text
    .replace(/(:\d+){1,2}$/, '')
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
  const root = projectPath?.replaceAll('\\', '/').replace(/\/+$/, '')
  if (root && path.startsWith(`${root}/`)) path = path.slice(root.length + 1)
  return /^[^\s:*?"<>|]+$/.test(path) && /[./]/.test(path) && !path.startsWith('/') ? path : null
}

export function externalUrl(text: string | undefined): string | null {
  if (!text || !/^https?:\/\/[^\s/]+\S*$/i.test(text)) return null
  return URL.canParse(text) ? text : null
}

const LISTING_MS = 15_000
const listings = new Map<string, { at: number; nodes: Promise<Map<string, boolean>> }>()

function folder(projectId: string, path: string): Promise<Map<string, boolean>> {
  const key = `${projectId}:${path}`
  const cached = listings.get(key)
  // Caduca porque el agente crea archivos mientras se lee el hilo.
  if (cached && Date.now() - cached.at < LISTING_MS) return cached.nodes
  const nodes = getExplorerTree(path, projectId).then(
    (tree) => new Map(tree.map((node) => [node.path, node.isDir])),
  )
  listings.set(key, { at: Date.now(), nodes })
  return nodes
}

/** Baja carpeta a carpeta y para en la primera que no existe: ni recorre el proyecto ni pide rutas inventadas. */
export async function projectHasFile(
  path: string,
  list: (folder: string) => Promise<Map<string, boolean>>,
): Promise<boolean> {
  const parts = path.split('/')
  for (let depth = 1; depth < parts.length; depth++)
    if (!(await list(parts.slice(0, depth - 1).join('/'))).get(parts.slice(0, depth).join('/')))
      return false
  return (await list(parts.slice(0, -1).join('/'))).get(path) === false
}

export function useProjectFile(text: string | undefined): (() => void) | null {
  const links = useContext(FileLinksContext)
  const path = links && text ? pathCandidate(text, links.projectPath) : null
  const projectId = links?.projectId
  const [found, setFound] = useState<string | null>(null)
  useEffect(() => {
    if (!path || !projectId) return
    let active = true
    projectHasFile(path, (name) => folder(projectId, name))
      .then((exists) => {
        if (active && exists) setFound(`${projectId}:${path}`)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [path, projectId])
  return links && path && found === `${projectId}:${path}` ? () => links.open(path) : null
}
