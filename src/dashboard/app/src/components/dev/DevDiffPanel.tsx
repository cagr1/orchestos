import { getChunks, MergeView, unifiedMergeView } from '@codemirror/merge'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'
import { Columns2, Rows3, Space } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Tooltip } from '@/components/ui/tooltip'
import { getGitChanges, getGitDiff } from '../../api/git'
import { t } from '../../i18n'
import { useDiffSettings } from '../../lib/diff-settings'
import { codePalette, editorChrome, languageFor, useThemeMode } from './code-theme'
import { diffIgnoringWhitespace } from './diff-whitespace'
import { parseDiffPatch } from './OrcaRightInspector'

export function numberedDiffLines(patch: string) {
  let oldLine = 0
  let newLine = 0
  let inHunk = false
  return parseDiffPatch(patch).lines.flatMap((text) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text)
    if (hunk) {
      oldLine = Number(hunk[1])
      newLine = Number(hunk[2])
      inHunk = true
      return [{ text, oldLine: null, newLine: null }]
    }
    if (!inHunk && /^(diff --git |index |--- |\+\+\+ )/.test(text)) return []
    if (text.startsWith('+')) return [{ text, oldLine: null, newLine: newLine++ }]
    if (text.startsWith('-')) return [{ text, oldLine: oldLine++, newLine: null }]
    if (text.startsWith(' ')) return [{ text, oldLine: oldLine++, newLine: newLine++ }]
    return [{ text, oldLine: null, newLine: null }]
  })
}

type DiffLine = ReturnType<typeof numberedDiffLines>[number]
export type SplitDiffRow = { header: string } | { left: DiffLine | null; right: DiffLine | null }

export function splitDiffRows(patch: string): SplitDiffRow[] {
  const lines = numberedDiffLines(patch)
  const rows: SplitDiffRow[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (line.text.startsWith('@@')) {
      rows.push({ header: line.text })
    } else if (line.text.startsWith('-') || line.text.startsWith('+')) {
      const removed: DiffLine[] = []
      const added: DiffLine[] = []
      while (i < lines.length && lines[i]!.text.startsWith('-')) removed.push(lines[i++]!)
      while (i < lines.length && lines[i]!.text.startsWith('+')) added.push(lines[i++]!)
      i--
      for (let j = 0; j < Math.max(removed.length, added.length); j++) {
        rows.push({ left: removed[j] ?? null, right: added[j] ?? null })
      }
    } else if (line.oldLine !== null && line.newLine !== null) {
      rows.push({ left: line, right: line })
    } else {
      rows.push({ header: line.text })
    }
  }
  return rows
}

function diffLineClass(text: string) {
  return text.startsWith('+')
    ? 'bg-emerald-500/10 [[data-diff-palette=colorblind]_&]:bg-sky-500/10 text-emerald-400 [[data-diff-palette=colorblind]_&]:text-sky-400'
    : text.startsWith('-')
      ? 'bg-red-500/10 [[data-diff-palette=colorblind]_&]:bg-orange-500/10 text-app-error [[data-diff-palette=colorblind]_&]:text-orange-400'
      : text.startsWith('@@')
        ? 'text-app-accent'
        : ''
}

const addedLine = '&.cm-merge-b .cm-changedLine'
const removedLine = '&.cm-merge-a .cm-changedLine, & .cm-deletedChunk'
const addedBar = '&.cm-merge-b .cm-changedLineGutter'
const removedBar = '&.cm-merge-a .cm-changedLineGutter, & .cm-deletedLineGutter'

function diffTheme(mode: ReturnType<typeof useThemeMode>) {
  const addedOpacity = mode === 'dark' ? 0.2 : 0.25
  const removedOpacity = mode === 'dark' ? 0.2 : 0.15
  const colorblind = 'html[data-diff-palette="colorblind"] '
  const lines = (selectors: string) =>
    selectors
      .split(', ')
      .map((selector) => colorblind + selector)
      .join(', ')
  return EditorView.theme(
    {
      [addedLine]: { backgroundColor: `rgba(155,185,85,${addedOpacity})` },
      [removedLine]: { backgroundColor: `rgba(255,0,0,${removedOpacity})` },
      [lines(addedLine)]: { backgroundColor: `rgba(0,122,255,${addedOpacity})` },
      [lines(removedLine)]: { backgroundColor: `rgba(255,128,0,${removedOpacity})` },
      [addedBar]: { background: 'rgb(110,160,50)' },
      [removedBar]: { background: 'rgb(220,60,60)' },
      [lines(addedBar)]: { background: 'rgb(0,122,255)' },
      [lines(removedBar)]: { background: 'rgb(255,128,0)' },
      '.cm-changeGutter': { width: '4px', paddingLeft: '0' },
      '.cm-deletedChunk': { paddingLeft: '6px' },
      '.cm-line, .cm-deletedLine, .cm-lineNumbers': { lineHeight: '1.5rem' },
    },
    { dark: mode === 'dark' },
  )
}

function FullFileDiff({
  path,
  original,
  modified,
  view,
  ignoreWhitespace,
}: {
  path: string
  original: string
  modified: string
  view: 'split' | 'unified'
  ignoreWhitespace: boolean
}) {
  const host = useRef<HTMLDivElement>(null)
  const mode = useThemeMode()
  const lastScroll = useRef<{ key: string; top: number } | null>(null)
  useEffect(() => {
    const parent = host.current
    if (!parent) return
    let cancelled = false
    let editor: EditorView | MergeView | undefined
    let scroller: HTMLElement | undefined
    const scrollKey = `${view}:${path}`
    void languageFor(path)
      .catch(() => [])
      .then((language) => {
        if (cancelled) return
        const extensions: Extension = [
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          lineNumbers(),
          editorChrome,
          codePalette(mode),
          diffTheme(mode),
          language,
        ]
        const diffConfig = ignoreWhitespace ? { override: diffIgnoringWhitespace } : undefined
        editor =
          view === 'split'
            ? new MergeView({
                parent,
                a: { doc: original, extensions },
                b: { doc: modified, extensions },
                highlightChanges: false,
                diffConfig,
              })
            : new EditorView({
                parent,
                doc: modified,
                extensions: [
                  extensions,
                  unifiedMergeView({
                    original,
                    mergeControls: false,
                    highlightChanges: false,
                    syntaxHighlightDeletions: true,
                    diffConfig,
                  }),
                ],
              })
        scroller = editor instanceof MergeView ? editor.dom : editor.scrollDOM
        const target = editor instanceof MergeView ? editor.b : editor
        const chunk = getChunks(target.state)?.chunks[0]
        if (lastScroll.current?.key === scrollKey) scroller.scrollTop = lastScroll.current.top
        else if (chunk) {
          const position = Math.min(chunk.fromB, target.state.doc.length)
          target.dispatch({ effects: EditorView.scrollIntoView(position, { y: 'center' }) })
        }
      })
    return () => {
      cancelled = true
      if (scroller) lastScroll.current = { key: scrollKey, top: scroller.scrollTop }
      editor?.destroy()
    }
  }, [path, original, modified, view, ignoreWhitespace, mode])
  return <div ref={host} className="h-full min-h-0" />
}

export function fullFileDiffContent(
  diff: { original: string | null; modified: string | null },
  ignoreWhitespace: boolean,
) {
  const { original, modified } = diff
  if (original == null || modified == null) return null
  if (
    !ignoreWhitespace &&
    original !== modified &&
    original.replace(/\r\n?/g, '\n') === modified.replace(/\r\n?/g, '\n')
  ) {
    return null
  }
  return { original, modified }
}

export function DevDiffPanel({
  projectId,
  path,
  revision,
  onOpenFile,
}: {
  projectId: string
  path: string
  revision: number
  onOpenFile: (path: string, options: { pin: boolean }) => void
}) {
  const settings = useDiffSettings()
  const [view, setView] = useState(settings.view)
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(settings.ignoreWhitespace)
  useEffect(() => setView(settings.view), [settings.view])
  useEffect(() => setIgnoreWhitespace(settings.ignoreWhitespace), [settings.ignoreWhitespace])
  const [diff, setDiff] = useState<
    (Awaited<ReturnType<typeof getGitDiff>> & { deleted: boolean }) | null
  >(null)
  const result = diff?.path === path ? diff : null
  const fullFile = result && fullFileDiffContent(result, ignoreWhitespace)
  const [error, setError] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision invalida el diff cuando el inspector detecta cambios en disco.
  useEffect(() => {
    let cancelled = false
    void Promise.all([
      getGitDiff(path, projectId, ignoreWhitespace),
      getGitChanges(projectId, ignoreWhitespace),
    ])
      .then(([response, changes]) => {
        if (cancelled) return
        setDiff({
          ...response,
          deleted: changes.files.some((file) => file.path === path && file.status === 'D'),
        })
        setError(false)
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })
    return () => {
      cancelled = true
    }
  }, [projectId, path, revision, ignoreWhitespace])
  return (
    <section
      data-diff-view={view}
      data-dev-diff-panel
      aria-label={t('Diff viewer')}
      className="flex flex-col flex-1 min-w-0 overflow-hidden bg-app-surface"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-app px-3 py-2 text-xs">
        {path ? (
          <Tooltip content={path}>
            <span className="truncate text-app-muted">{t('{path} (diff)', { path })}</span>
          </Tooltip>
        ) : (
          <span className="truncate text-app-muted">{t('{path} (diff)', { path })}</span>
        )}
        <div className="flex items-center gap-1">
          <fieldset
            aria-label={t('Diff view')}
            className="min-w-0 flex rounded-control border border-app"
          >
            {(['unified', 'split'] as const).map((mode) => {
              const Icon = mode === 'unified' ? Rows3 : Columns2
              const label = mode === 'unified' ? t('Unified') : t('Split')
              return label ? (
                <Tooltip content={label} key={mode}>
                  <button
                    type="button"
                    aria-label={label}
                    aria-pressed={view === mode}
                    onClick={() => setView(mode)}
                    className={`p-1 rounded-control ${view === mode ? 'bg-app-surface text-app' : 'text-app-muted hover:text-app'}`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                </Tooltip>
              ) : (
                <button
                  key={mode}
                  type="button"
                  aria-label={label}
                  aria-pressed={view === mode}
                  onClick={() => setView(mode)}
                  className={`p-1 rounded-control ${view === mode ? 'bg-app-surface text-app' : 'text-app-muted hover:text-app'}`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              )
            })}
          </fieldset>
          <Tooltip content={t('Ignore whitespace')}>
            <button
              type="button"
              aria-label={t('Ignore whitespace')}
              aria-pressed={ignoreWhitespace}
              onClick={() => setIgnoreWhitespace((value) => !value)}
              className={`p-1 rounded-control ${ignoreWhitespace ? 'bg-app-surface text-app' : 'text-app-muted hover:text-app'}`}
            >
              <Space className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          <button
            type="button"
            disabled={!result || result.deleted || error}
            onClick={() => onOpenFile(path, { pin: true })}
            className="shrink-0 rounded-control px-2 py-1 text-app-muted hover:text-app hover:bg-app-surface disabled:opacity-50"
          >
            {t('Open file')}
          </button>
        </div>
      </header>
      <div className="flex-1 min-h-0 overflow-auto font-mono text-xs leading-6 text-app-muted">
        {error ? (
          <p role="alert" className="p-3">
            {t('Could not read git changes')}
          </p>
        ) : !result ? (
          <p className="p-3">{t('Loading…')}</p>
        ) : fullFile ? (
          <FullFileDiff
            path={path}
            original={fullFile.original}
            modified={fullFile.modified}
            view={view}
            ignoreWhitespace={ignoreWhitespace}
          />
        ) : view === 'split' ? (
          <pre data-diff-split className="w-max min-w-full py-2">
            {splitDiffRows(result.patch).map((row, index) =>
              'header' in row ? (
                <div key={index} className="px-2 text-app-accent">
                  {row.header}
                </div>
              ) : (
                <div key={index} data-diff-split-row className="grid grid-cols-2">
                  {(['left', 'right'] as const).map((side) => {
                    const line = row[side]
                    return (
                      <div
                        key={side}
                        data-diff-side={side}
                        data-diff-added={line?.text.startsWith('+') || undefined}
                        data-diff-removed={line?.text.startsWith('-') || undefined}
                        className={`flex min-w-0 px-2 border-r border-app ${diffLineClass(line?.text ?? '')}`}
                      >
                        <span
                          aria-hidden="true"
                          className="inline-block w-12 shrink-0 select-none pr-3 text-right opacity-60"
                        >
                          {side === 'left' ? line?.oldLine : line?.newLine}
                        </span>
                        <span>{line?.text ?? ' '}</span>
                      </div>
                    )
                  })}
                </div>
              ),
            )}
          </pre>
        ) : (
          <pre className="w-max min-w-full py-2">
            {numberedDiffLines(result.patch).map((line, index) => (
              <div
                key={index}
                data-diff-added={line.text.startsWith('+') || undefined}
                data-diff-removed={line.text.startsWith('-') || undefined}
                className={`flex px-2 ${diffLineClass(line.text)}`}
              >
                <span
                  aria-hidden="true"
                  className="inline-block w-12 shrink-0 select-none pr-3 text-right opacity-60"
                >
                  {line.oldLine}
                </span>
                <span
                  aria-hidden="true"
                  className="inline-block w-12 shrink-0 select-none pr-3 text-right opacity-60"
                >
                  {line.newLine}
                </span>
                <span>{line.text}</span>
              </div>
            ))}
          </pre>
        )}
      </div>
    </section>
  )
}
