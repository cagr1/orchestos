import { FileText } from 'lucide-react'
import type React from 'react'
import { docLinks } from '../../lib/docLinks'
import type { ProjectContext } from '../../types/orchestos'
import { EmptyState } from '../common/ViewStateFeedback'
import { ThreadMarkdown } from '../thread/ThreadMarkdown'

interface ContextViewProps {
  context?: ProjectContext
  error?: string | null
}

export const ContextView: React.FC<ContextViewProps> = ({ context, error }) => (
  <div data-view="context" className="flex min-h-full flex-1 flex-col overflow-hidden">
    <div data-view-content="context" className="flex-1 overflow-y-auto px-6 py-4">
      {error ? (
        <p role="alert" className="text-xs text-app-error">
          {error}
        </p>
      ) : !context ? (
        <p role="status" className="text-xs text-app-muted">
          Loading CONTEXT.md…
        </p>
      ) : !context.contextDoc.trim() ? (
        <EmptyState
          icon={FileText}
          title="No CONTEXT.md"
          description="This project has no context document yet."
        />
      ) : (
        <ThreadMarkdown text={docLinks(context.contextDoc)} streaming={false} />
      )}
    </div>
  </div>
)
