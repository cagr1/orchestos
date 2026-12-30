import { Check } from 'lucide-react'
import { type ComponentProps, createContext, useContext } from 'react'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import { defaultRemarkPlugins, Streamdown } from 'streamdown'
import { usePrefersReducedMotion } from '@/hooks/use-prefers-reduced-motion'
import { TOKEN_CLASSES } from '../../lib/highlight'
import { threadCodeHighlighter } from './code-highlighter'
import { externalUrl, useProjectFile } from './fileLinks'

const REMARK_PLUGINS = [...Object.values(defaultRemarkPlugins), remarkGfm, remarkBreaks]

const CLASS_NAME =
  'prose prose-invert max-w-none w-full whitespace-normal [&_p]:mb-2 [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 [&_:not(pre)>code]:bg-app-bg [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:rounded-control [&_:not(pre)>code]:border [&_:not(pre)>code]:border-app [&_:not(pre)>code]:font-mono [&_strong]:font-bold [&_strong]:text-app [&_[data-streamdown=code-block]]:!block [&_[data-streamdown=code-block]]:!w-full [&_[data-streamdown=code-block]]:!border [&_[data-streamdown=code-block]]:!border-[color:color-mix(in_srgb,var(--app-border)_50%,transparent)] [&_[data-streamdown=code-block]]:!rounded-control [&_[data-streamdown=code-block]]:!bg-app-bg [&_[data-streamdown=code-block]]:!p-0 [&_[data-streamdown=code-block-header]]:!flex [&_[data-streamdown=code-block-header]]:!items-center [&_[data-streamdown=code-block-header]]:!px-2.5 [&_[data-streamdown=code-block-header]>*]:!ml-0 [&_[data-streamdown=code-block-body]]:!border-0 [&_[data-streamdown=code-block-body]]:!rounded-none [&_[data-streamdown=code-block-body]]:!bg-transparent [&_[data-streamdown=code-block-body]]:!px-2.5 [&_[data-streamdown=code-block-actions]]:!-translate-y-2 [&_[data-streamdown=code-block-actions]]:!flex [&_[data-streamdown=code-block-actions]]:!items-center [&_[data-streamdown=code-block-actions]]:!border-0 [&_[data-streamdown=code-block-actions]]:!rounded-none [&_[data-streamdown=code-block-actions]]:!bg-transparent [&_[data-streamdown=code-block-actions]]:!px-2.5'

// Por contexto: Streamdown memoriza los bloques y no volvería a pintarlos al terminar el texto.
const StreamingContext = createContext(false)

const LINK_CLASS = 'wrap-anywhere font-medium text-primary underline'

function ExternalLink({
  href,
  children,
}: {
  href: string
  children: ComponentProps<'a'>['children']
}) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
      {children}
    </a>
  )
}

function MarkdownLink({ href, children }: ComponentProps<'a'>) {
  // Una URL a medio escribir abriría otra página.
  const url = useContext(StreamingContext) ? null : externalUrl(href)
  return url ? <ExternalLink href={url}>{children}</ExternalLink> : <span>{children}</span>
}

function InlineCode({
  children,
  node: _node,
  ...props
}: ComponentProps<'code'> & { node?: unknown }) {
  const streaming = useContext(StreamingContext)
  const text = !streaming && typeof children === 'string' ? children : undefined
  const openFile = useProjectFile(text)
  const url = externalUrl(text)
  const code = (
    <code
      {...props}
      data-streamdown="inline-code"
      className="rounded bg-muted px-1.5 py-0.5 font-mono text-sm"
    >
      {children}
    </code>
  )
  if (url) return <ExternalLink href={url}>{code}</ExternalLink>
  if (!openFile) return code
  return (
    <button type="button" data-file-link="" onClick={openFile} className={LINK_CLASS}>
      {code}
    </button>
  )
}

const COMPONENTS = {
  inlineCode: InlineCode,
  a: MarkdownLink,
  input: ({ checked, type }: { checked?: boolean; type?: string }) => {
    if (type === 'checkbox') {
      return (
        // biome-ignore lint/a11y/useSemanticElements: es la marca de un documento, no un campo de formulario
        <span
          role="checkbox"
          aria-checked={!!checked}
          aria-disabled
          tabIndex={-1}
          className="inline-flex items-center justify-center w-3.5 h-3.5 mr-1.5 align-middle rounded-[3px] border border-app bg-app-elevated text-app-accent"
        >
          {checked ? <Check className="w-2.5 h-2.5 stroke-[3]" /> : null}
        </span>
      )
    }
    return <input type={type} defaultChecked={checked} readOnly />
  },
}

export function ThreadMarkdown({ text, streaming }: { text: string; streaming: boolean }) {
  const reduced = usePrefersReducedMotion()
  return (
    <div className={`${CLASS_NAME} ${TOKEN_CLASSES}`}>
      <StreamingContext.Provider value={streaming}>
        <Streamdown
          mode="streaming"
          animated={!reduced}
          isAnimating={streaming}
          parseIncompleteMarkdown
          remarkPlugins={REMARK_PLUGINS}
          components={COMPONENTS}
          controls={{ code: { copy: true, download: false }, table: false, mermaid: false }}
          lineNumbers={false}
          plugins={{ code: threadCodeHighlighter }}
        >
          {text}
        </Streamdown>
      </StreamingContext.Provider>
    </div>
  )
}
