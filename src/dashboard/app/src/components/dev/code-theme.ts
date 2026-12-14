import { cssLanguage } from '@codemirror/lang-css'
import {
  HighlightStyle,
  LanguageDescription,
  LanguageSupport,
  LRLanguage,
  language,
  languageDataProp,
  syntaxHighlighting,
  syntaxTree,
  syntaxTreeAvailable,
  type TagStyle,
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { type EditorState, type Extension, RangeSetBuilder } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view'
import { getStyleTags, styleTags, Tag, tagHighlighter, tags } from '@lezer/highlight'
import { useEffect, useState } from 'react'

type ThemeMode = 'dark' | 'light'
const jsonPropertyName = Tag.define(tags.propertyName)
const jsonPropertyTags = styleTags({ PropertyName: jsonPropertyName })

export async function languageFor(path: string): Promise<Extension> {
  const filename = path.split(/[/\\]/).pop() ?? path
  const description =
    LanguageDescription.matchFilename(languages, filename) ??
    LanguageDescription.matchFilename(languages, filename.toLowerCase())
  if (!description) return []
  const support = await description.load()
  // En un archivo CSS el resaltador va también sin ámbito: el diff pinta las líneas borradas sin él.
  if (support.language === cssLanguage) return [support, syntaxHighlighting(cssHighlighter)]
  if (support.language instanceof LRLanguage && support.language.name === 'json') {
    return new LanguageSupport(
      support.language.configure({ props: [jsonPropertyTags] }),
      support.support,
    )
  }
  return support
}

const palette = {
  dark: {
    keyword: '#569CD6',
    control: '#C586C0',
    function: '#DCDCAA',
    type: '#4EC9B0',
    variable: '#9CDCFE',
    jsonProperty: '#9CDCFE',
    string: '#CE9178',
    number: '#B5CEA8',
    comment: '#6A9955',
    regexp: '#D16969',
    label: '#569CD6',
    attribute: '#9CDCFE',
    angle: '#808080',
    text: '#CCCCCC',
  },
  light: {
    keyword: '#0000FF',
    control: '#AF00DB',
    function: '#795E26',
    type: '#267F99',
    variable: '#001080',
    jsonProperty: '#0451A5',
    string: '#A31515',
    number: '#098658',
    comment: '#008000',
    regexp: '#811F3F',
    label: '#800000',
    attribute: '#E50000',
    angle: '#800000',
    text: '#3B3B3B',
  },
}

function vscodeSpecs(mode: ThemeMode): TagStyle[] {
  const colors = palette[mode]
  return [
    { tag: [tags.variableName, tags.propertyName], color: colors.variable },
    { tag: jsonPropertyName, color: colors.jsonProperty },
    {
      tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
      color: colors.function,
    },
    { tag: [tags.typeName, tags.className], color: colors.type },
    { tag: [tags.keyword, tags.constant(tags.name), tags.bool, tags.null], color: colors.keyword },
    { tag: [tags.controlKeyword, tags.moduleKeyword], color: colors.control },
    { tag: tags.string, color: colors.string },
    { tag: tags.number, color: colors.number },
    { tag: tags.comment, color: colors.comment },
    { tag: tags.regexp, color: colors.regexp },
    { tag: tags.tagName, color: colors.label },
    { tag: tags.attributeName, color: colors.attribute },
    { tag: tags.angleBracket, color: colors.angle },
    { tag: tags.heading, color: colors.keyword, fontWeight: 'bold' },
  ]
}

export function vscodeHighlight(mode: ThemeMode): HighlightStyle {
  return HighlightStyle.define(vscodeSpecs(mode))
}

const bracketPalette = {
  dark: ['#FFD700', '#DA70D6', '#179FFF'],
  light: ['#0431FA', '#319331', '#7B3814'],
}
const opening = '([{'
const closing = ')]}'

export function bracketDepths(state: EditorState, from: number, to: number) {
  const text = state.doc.sliceString(0, to)
  const excluded: { from: number; to: number }[] = []
  syntaxTree(state).iterate({
    to,
    enter(node) {
      const styles = getStyleTags(node)?.tags
      const quotedProperty =
        styles?.some((tag) => tag.set.includes(tags.propertyName)) &&
        /^["'`]/.test(text[node.from] ?? '')
      if (node.name === 'TemplateString') {
        const interpolations = node.node.getChildren('Interpolation')
        if (interpolations.length > 0) {
          let start = node.from
          for (const interpolation of interpolations) {
            excluded.push({ from: start, to: interpolation.from })
            start = interpolation.to
          }
          excluded.push({ from: start, to: node.to })
          return
        }
      }
      if (
        quotedProperty ||
        styles?.some(
          (tag) =>
            tag.set.includes(tags.string) ||
            tag.set.includes(tags.comment) ||
            tag.set.includes(tags.regexp),
        )
      ) {
        excluded.push({ from: node.from, to: node.to })
        return false
      }
    },
  })
  excluded.sort((a, b) => a.from - b.from)
  const stack: number[] = []
  const brackets: { pos: number; depth: number }[] = []
  let range = 0
  for (const match of text.matchAll(/[()[\]{}]/g)) {
    const pos = match.index
    while (excluded[range]?.to <= pos) range++
    if (excluded[range]?.from <= pos) continue
    const open = opening.indexOf(match[0])
    if (open >= 0) {
      stack.push(open)
    } else if (stack.at(-1) !== closing.indexOf(match[0])) {
      continue
    }
    if (pos >= from) brackets.push({ pos, depth: stack.length - 1 })
    if (open < 0) stack.pop()
  }
  return brackets
}

export function bracketColors(mode: ThemeMode): Extension {
  const marks = bracketPalette[mode].map((color) =>
    Decoration.mark({ attributes: { style: `color: ${color}` } }),
  )
  function decorate(view: EditorView): DecorationSet {
    const builder = new RangeSetBuilder<Decoration>()
    const visible = view.visibleRanges
    const last = visible.at(-1)
    if (!last || (view.state.facet(language) && !syntaxTreeAvailable(view.state, last.to))) {
      return Decoration.none
    }
    const brackets = bracketDepths(view.state, visible[0].from, last.to)
    let range = 0
    for (const { pos, depth } of brackets) {
      while (visible[range].to <= pos) range++
      if (visible[range].from <= pos) builder.add(pos, pos + 1, marks[depth % marks.length])
    }
    return builder.finish()
  }
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = decorate(view)
      }

      update(update: ViewUpdate) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          syntaxTree(update.state) !== syntaxTree(update.startState)
        ) {
          this.decorations = decorate(update.view)
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  )
}

/** VS Code pinta CSS con su propia paleta (selectores dorados, propiedades celestes), también dentro de `<style>`. */
const cssPalette = {
  dark: { selector: '#D7BA7D', property: '#9CDCFE', value: '#CE9178', atRule: '#C586C0' },
  light: { selector: '#800000', property: '#E50000', value: '#0451A5', atRule: '#AF00DB' },
}

/**
 * Clases propias y el tema de la vista (`.ͼtema .cm-css-*`, más específico que las de la paleta general): en CSS ganan
 * sin depender del orden de las hojas de estilo. La general queda sin ámbito: el diff pinta los bloques borrados sin él.
 */
const cssHighlighter = tagHighlighter([
  {
    tag: [tags.tagName, tags.className, tags.constant(tags.className), tags.labelName],
    class: 'cm-css-selector',
  },
  { tag: tags.propertyName, class: 'cm-css-property' },
  { tag: [tags.atom, tags.color], class: 'cm-css-value' },
  { tag: tags.definitionKeyword, class: 'cm-css-at-rule' },
])

function cssHighlight(mode: ThemeMode): Extension {
  const colors = cssPalette[mode]
  return [
    syntaxHighlighting({
      style: (styleTags) => cssHighlighter.style(styleTags),
      scope: (type) => type.prop(languageDataProp) === cssLanguage.data,
    }),
    EditorView.theme({
      '.cm-css-selector': { color: colors.selector },
      '.cm-css-property': { color: colors.property },
      '.cm-css-value': { color: colors.value },
      '.cm-css-at-rule': { color: colors.atRule },
    }),
  ]
}

export function codePalette(mode: ThemeMode): Extension {
  return [
    EditorView.theme({ '.cm-content': { color: palette[mode].text } }),
    syntaxHighlighting(vscodeHighlight(mode)),
    cssHighlight(mode),
    bracketColors(mode),
  ]
}

export const editorChrome = EditorView.theme({
  '&': { height: '100%', color: 'var(--app-text)', backgroundColor: 'var(--app-surface)' },
  '.cm-scroller': { fontFamily: 'inherit', overflow: 'auto' },
  '.cm-content': { caretColor: 'var(--app-accent)', padding: '12px 0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--app-accent)' },
  '.cm-gutters': {
    color: 'var(--app-text-muted)',
    backgroundColor: 'var(--app-surface)',
    border: 'none',
  },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--app-surface-elevated)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--app-border)',
  },
  '.cm-panels, .cm-tooltip': {
    color: 'var(--app-text)',
    backgroundColor: 'var(--app-bg)',
    borderColor: 'var(--app-border)',
  },
  '.cm-searchMatch, .cm-matchingBracket': { outline: '1px solid var(--app-accent)' },
})

export function useThemeMode(): ThemeMode {
  const [mode, setMode] = useState<ThemeMode>(() =>
    globalThis.document?.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
  )
  useEffect(() => {
    const root = document.documentElement
    const update = () => setMode(root.dataset.theme === 'light' ? 'light' : 'dark')
    const observer = new MutationObserver(update)
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
    update()
    return () => observer.disconnect()
  }, [])
  return mode
}
