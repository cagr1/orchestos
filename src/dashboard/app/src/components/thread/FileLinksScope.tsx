import { type ReactNode, useContext } from 'react'
import { FileLinksContext } from './fileLinks'

/** Los enlaces abren en el proyecto activo: un hilo de otro proyecto (o de ninguno) no enlaza. */
export function FileLinksScope({
  projectId,
  children,
}: {
  projectId: string | null | undefined
  children: ReactNode
}) {
  const links = useContext(FileLinksContext)
  return (
    <FileLinksContext.Provider value={links && links.projectId === projectId ? links : null}>
      {children}
    </FileLinksContext.Provider>
  )
}
