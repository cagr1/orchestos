import { type LucideIcon, Plus } from 'lucide-react'
import type React from 'react'
import { Button } from '@/components/ui/button'

interface EmptyStateProps {
  icon: LucideIcon
  title: string
  description: string
  actionLabel?: string
  onAction?: () => void
  className?: string
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
  className = '',
}) => {
  return (
    <div
      className={`flex flex-col items-center justify-center p-8 text-center max-w-md mx-auto my-8 ${className}`}
    >
      <Icon className="w-5 h-5 text-app-muted mb-3" />
      <h3 className="text-[13px] font-semibold text-app mb-1">{title}</h3>
      <p className="text-xs text-app-muted max-w-sm mb-4 leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <Button size="compact" leadingIcon={Plus} onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  )
}

interface SkeletonViewProps {
  rows?: number
  type?: 'table' | 'cards' | 'list'
}

export const SkeletonView: React.FC<SkeletonViewProps> = ({ rows = 4, type = 'list' }) => {
  return (
    <div className="p-4 space-y-3 motion-safe:animate-pulse">
      <div className="h-5 w-48 bg-app-elevated rounded-control mb-4" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="p-3 rounded-card bg-app-surface border border-app space-y-2">
          <div className="flex items-center justify-between">
            <div className="h-3.5 w-1/3 bg-app-elevated rounded-control" />
            <div className="h-3 w-16 bg-app-elevated rounded-pill" />
          </div>
          <div className="h-3 w-3/4 bg-app-elevated/60 rounded-control" />
        </div>
      ))}
    </div>
  )
}
