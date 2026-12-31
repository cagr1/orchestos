import ts from 'typescript'
import ignored from './i18n-ignore.json'

const TEXT_ATTRIBUTES = new Set([
  'title',
  'body',
  'placeholder',
  'alt',
  'aria-label',
  'aria-description',
  'aria-valuetext',
  'aria-roledescription',
  'ariaLabel',
  'label',
  'description',
  'hint',
  'tooltip',
  'subtitle',
  'emptyText',
  'content',
  'message',
  'confirmLabel',
  'cancelLabel',
  'actionLabel',
  'heading',
  'caption',
  'detail',
])
const TEXT_CALL =
  /^(show\w*(Toast|Success|Error)|toast(\.\w+)?|set\w*(Error|Notice|Message|Warning)|(window\.)?(confirm|alert|prompt))$/
/** Marcas, comandos y códigos: iguales en todos los idiomas. */
const UNTRANSLATED = new Set<string>(ignored)

const PROSE = /^[A-ZÁÉÍÓÚ¿¡][a-zé'’]+([ .,…:?]|$)|^(\{\} )?[a-z']{2,}( ([a-z']+|\{\}))+[.…]?$/
const NOT_PROSE =
  /[[\]<>=]|;$|: [^ ]+;|^use client$|^noopener|^\/|^[a-z]+-[a-z]|\b(flex|grid|absolute|relative|truncate|rounded|inline|text-|bg-|px-|py-|h-|w-|monospace)\b/
const LOGIC_CALL =
  /^(t|tn|tx|msg|cn|clsx|cva|fetch|request\w*|console\.\w+|(.*\.)?(getItem|setItem|removeItem|querySelector(All)?|addEventListener|removeEventListener|closest|matches|matchMedia|startsWith|endsWith|includes|indexOf|split|join|has|get|set|setProperty|postMessage))$/
const LOGIC_ATTRIBUTE =
  /^(className|style|d|id|key|type|name|role|variant|size|value|href|src|data-.*)$/

/** Un literal que se compara, nombra una tecla o alimenta una API no es texto. */
function isLogic(node: ts.Node, file: ts.SourceFile): boolean {
  const parent = node.parent
  if (ts.isBinaryExpression(parent) && /^[!=]==?$/.test(parent.operatorToken.getText(file)))
    return true
  if (ts.isCaseClause(parent) || ts.isElementAccessExpression(parent)) return true
  if (ts.isPropertyAssignment(parent) && parent.name === node) return true
  if (
    ts.isArrayLiteralExpression(parent) &&
    ts.isPropertyAccessExpression(parent.parent) &&
    parent.parent.name.text === 'includes'
  )
    return true
  for (let up: ts.Node | undefined = parent; up; up = up.parent) {
    if (ts.isCallExpression(up)) {
      if (LOGIC_CALL.test(up.expression.getText(file))) return true
    }
    if (ts.isJsxAttribute(up)) return LOGIC_ATTRIBUTE.test(up.name.getText(file))
    if (ts.isPropertyAssignment(up) && up.name.getText(file) === 'keywords') return true
    if (ts.isFunctionLike(up) || ts.isBlock(up)) return false
  }
  return false
}

export interface VisibleText {
  node: ts.Node
  text: string
  line: number
}
export interface Message {
  text: string
  plural: boolean
  line: number
}

const hasWords = (text: string) =>
  !/^(https?:\/\/\S+|#[\da-f]{3,8})$/i.test(text) && /\p{L}{2,}/u.test(text.replace(/&#?\w+;/g, ''))
export const normalizeJsxText = (text: string) =>
  text
    .split('\n')
    .map((line, i, all) => {
      let part = line
      if (i > 0) part = part.trimStart()
      if (i < all.length - 1) part = part.trimEnd()
      return part
    })
    .filter(Boolean)
    .join(' ')

export function parse(source: string, path: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
}

/** Texto que ve el usuario y no pasa por `t`, `tn` o `msg`. */
export function untranslated(file: ts.SourceFile): VisibleText[] {
  const found: VisibleText[] = []
  const add = (node: ts.Node, text: string) => {
    const clean = text.trim()
    if (!hasWords(clean) || UNTRANSLATED.has(clean)) return
    found.push({
      node,
      text: clean,
      line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
    })
  }
  const literals = (node: ts.Node | undefined): void => {
    if (!node) return
    if (ts.isStringLiteralLike(node)) add(node, node.text)
    else if (ts.isTemplateExpression(node)) {
      if (hasWords(node.head.text + node.templateSpans.map((s) => ` ${s.literal.text}`).join('')))
        add(node, node.getText(file))
    } else if (ts.isConditionalExpression(node)) {
      literals(node.whenTrue)
      literals(node.whenFalse)
    } else if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) literals(node.right)
      else if (
        op === ts.SyntaxKind.BarBarToken ||
        op === ts.SyntaxKind.QuestionQuestionToken ||
        op === ts.SyntaxKind.PlusToken
      ) {
        literals(node.left)
        literals(node.right)
      }
    } else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node))
      literals(node.expression)
    else if (ts.isJsxExpression(node)) literals(node.expression)
  }
  /** Fuera de JSX no hay contexto que diga qué es texto: cuenta lo que se lee como una frase. */
  const sentence = (node: ts.Node): void => {
    const text = ts.isStringLiteralLike(node)
      ? node.text
      : ts.isTemplateExpression(node)
        ? node.head.text + node.templateSpans.map(({ literal }) => `{}${literal.text}`).join('')
        : ''
    const clean = text.trim()
    if (!clean || NOT_PROSE.test(clean) || !PROSE.test(clean) || UNTRANSLATED.has(clean)) return
    add(node, clean)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isLiteralTypeNode(node)) return
    if (ts.isJsxText(node)) add(node, normalizeJsxText(node.text))
    else if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) literals(node.expression)
    else if (ts.isJsxAttribute(node) && TEXT_ATTRIBUTES.has(node.name.getText(file)))
      literals(node.initializer)
    else if (
      ts.isPropertyAssignment(node) &&
      TEXT_ATTRIBUTES.has(node.name.getText(file).replace(/['"]/g, ''))
    )
      literals(node.initializer)
    else if (ts.isCallExpression(node) && TEXT_CALL.test(node.expression.getText(file)))
      node.arguments
        .filter((a) => !(ts.isStringLiteralLike(a) && /^[a-z-]+$/.test(a.text)))
        .forEach(literals)
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      if (!isLogic(node, file)) sentence(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return [...new Map(found.map((entry) => [entry.node, entry])).values()]
}

/** Claves usadas y usos que el check no puede seguir. */
export function messages(file: ts.SourceFile): {
  used: Message[]
  errors: { text: string; line: number }[]
} {
  const used: Message[] = []
  const errors: { text: string; line: number }[] = []
  const visit = (node: ts.Node, inFunction: boolean): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      ['t', 'tn', 'tx', 'msg'].includes(node.expression.text)
    ) {
      const name = node.expression.text
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1
      const argument = node.arguments[name === 'tn' ? 2 : 0]
      if (argument && ts.isStringLiteralLike(argument))
        used.push({ text: argument.text, plural: name === 'tn', line })
      else if (
        name !== 't' ||
        (argument && (ts.isTemplateExpression(argument) || ts.isBinaryExpression(argument)))
      )
        errors.push({ text: `${name}() pide un literal: ${node.getText(file).slice(0, 80)}`, line })
      if (name !== 'msg' && !inFunction)
        errors.push({
          text: `${name}() fuera de una función se queda en el idioma inicial; usar msg()`,
          line,
        })
    }
    const nested = inFunction || ts.isFunctionLike(node)
    ts.forEachChild(node, (child) => visit(child, nested))
  }
  visit(file, false)
  return { used, errors }
}
