import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, indentOnInput } from '@codemirror/language'
import { search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { useEffect, useRef } from 'react'
import { useEditorSettings } from '@/lib/editor-settings'
import { codePalette, editorChrome, languageFor, useThemeMode } from './code-theme'

export function CodeEditor({
  path,
  value,
  onChange,
  onSave,
}: {
  path: string
  value: string
  onChange: (text: string) => void
  onSave: () => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const callbacks = useRef({ onChange, onSave })
  callbacks.current = { onChange, onSave }
  const initial = useRef(value)
  initial.current = value
  const external = useRef(false)
  const mode = useThemeMode()
  const language = useRef(new Compartment())
  const palette = useRef(new Compartment())
  const settings = useEditorSettings()
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const wrapCompartment = useRef(new Compartment())
  const fontCompartment = useRef(new Compartment())
  useEffect(() => {
    if (!host.current) return
    const initialSettings = settingsRef.current
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initial.current,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          history(),
          drawSelection(),
          bracketMatching(),
          indentOnInput(),
          search(),
          language.current.of([]),
          palette.current.of([]),
          editorChrome,
          wrapCompartment.current.of(initialSettings.wordWrap ? EditorView.lineWrapping : []),
          fontCompartment.current.of(
            EditorView.theme({
              '.cm-scroller': {
                fontSize: `${initialSettings.fontSize}px`,
                lineHeight: `${initialSettings.fontSize * 2}px`,
              },
              '.cm-content': { fontSize: `${initialSettings.fontSize}px` },
            }),
          ),
          EditorView.contentAttributes.of({ 'aria-label': path }),
          keymap.of([
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                callbacks.current.onSave()
                return true
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
            ...searchKeymap,
            indentWithTab,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !external.current)
              callbacks.current.onChange(update.state.doc.toString())
          }),
        ],
      }),
    })
    view.current = editor
    void languageFor(path).then(
      (extension) => {
        if (view.current === editor)
          editor.dispatch({ effects: language.current.reconfigure(extension) })
      },
      () => {},
    )
    return () => {
      editor.destroy()
      view.current = null
    }
  }, [path])
  // biome-ignore lint/correctness/useExhaustiveDependencies: path replaces the view and its compartments.
  useEffect(() => {
    view.current?.dispatch({ effects: palette.current.reconfigure(codePalette(mode)) })
  }, [mode, path])
  useEffect(() => {
    const editor = view.current
    if (!editor) return
    editor.dispatch({
      effects: [
        wrapCompartment.current.reconfigure(settings.wordWrap ? EditorView.lineWrapping : []),
        fontCompartment.current.reconfigure(
          EditorView.theme({
            '.cm-scroller': {
              fontSize: `${settings.fontSize}px`,
              lineHeight: `${settings.fontSize * 2}px`,
            },
            '.cm-content': { fontSize: `${settings.fontSize}px` },
          }),
        ),
      ],
    })
  }, [settings.wordWrap, settings.fontSize])
  useEffect(() => {
    const editor = view.current
    if (!editor || editor.state.doc.toString() === value) return
    external.current = true
    try {
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: value },
        effects: editor.scrollSnapshot(),
      })
    } finally {
      external.current = false
    }
  }, [value])
  return <div ref={host} data-file-editor className="h-full min-h-0 font-mono" />
}
