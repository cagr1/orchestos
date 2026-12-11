import {
  Book,
  Bot,
  Code,
  Database,
  FolderOpen,
  Gamepad2,
  Globe,
  Package,
  Rocket,
  Server,
  Smartphone,
  Wrench,
} from 'lucide-react'
import { PROJECT_ICONS, type ProjectIconName } from '../../../../../projects/settings'

export { PROJECT_ICONS }

// Folder with a code mark: the default look of a project.
function ProjectFolder(props: { className?: string; 'data-project-icon'?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={props.className}
      data-project-icon={props['data-project-icon']}
      aria-hidden="true"
    >
      <path d="M11 15 L13 17.5" />
      <path d="M13 12.5 L11 15" />
      <path d="M16.5 12.5 L18.5 15" />
      <path d="M18.5 15 L16.5 17.5" />
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z" />
    </svg>
  )
}

const icons = {
  FolderClosed: ProjectFolder,
  Folder: ProjectFolder,
  Code,
  Globe,
  Server,
  Database,
  Smartphone,
  Bot,
  Package,
  Rocket,
  Wrench,
  Book,
  Gamepad2,
}

export function ProjectIcon({
  name,
  className,
  open = false,
}: {
  name?: string | null
  className?: string
  open?: boolean
}) {
  const key = PROJECT_ICONS.includes(name as ProjectIconName)
    ? (name as ProjectIconName)
    : 'FolderClosed'
  const Icon = open && icons[key] === ProjectFolder ? FolderOpen : icons[key]
  return <Icon aria-hidden="true" data-project-icon={key} className={className} />
}
