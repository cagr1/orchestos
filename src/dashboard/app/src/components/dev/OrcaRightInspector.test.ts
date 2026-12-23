import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FileNode, ProjectItem } from '../../types/orchestos'
import {
  allExplorerFolders,
  attachExplorerChildren,
  buildChangesTree,
  foldersToLoad,
  OrcaRightInspector,
  refreshExplorerLevel,
} from './OrcaRightInspector'

describe('OrcaRightInspector file tree', () => {
  test('keeps __proto__ folders and their descendants as own search paths', () => {
    const folders = allExplorerFolders([
      {
        name: '__proto__',
        path: '__proto__',
        isDir: true,
        children: [{ name: 'nested', path: '__proto__/nested', isDir: true }],
      },
    ])

    expect(Object.hasOwn(folders, '__proto__')).toBe(true)
    expect(Object.hasOwn(folders, '__proto__/nested')).toBe(true)
    expect(Object.entries(folders)).toContainEqual(['__proto__', true])
    expect(folders['__proto__/nested']).toBe(true)
  })

  test('loads folder entries into the matching node without mutating the root', async () => {
    const root: FileNode[] = [{ name: 'src', path: 'src', isDir: true }]
    const children: FileNode[] = [{ name: 'main.ts', path: 'src/main.ts', isDir: false }]
    const getExplorerTree = async (path: string, projectId: string) => {
      expect(path).toBe('src')
      expect(projectId).toBe('project-1')
      return children
    }

    const loaded = attachExplorerChildren(root, 'src', await getExplorerTree('src', 'project-1'))
    expect(loaded).toEqual([{ ...root[0], children }])
    expect(root[0]?.children).toBeUndefined()
  })

  test('replaces a matching folder at any tree depth', () => {
    const root: FileNode[] = [
      {
        name: 'src',
        path: 'src',
        isDir: true,
        children: [{ name: 'nested', path: 'src/nested', isDir: true }],
      },
    ]
    const children: FileNode[] = [{ name: 'index.ts', path: 'src/nested/index.ts', isDir: false }]
    expect(
      attachExplorerChildren(root, 'src/nested', children)[0]?.children?.[0]?.children,
    ).toEqual(children)
  })

  test('attaches a late folder response to a refreshed tree instance', () => {
    const refreshedRoot: FileNode[] = [{ name: 'src', path: 'src', isDir: true }]
    const children: FileNode[] = [{ name: 'index.ts', path: 'src/index.ts', isDir: false }]

    expect(attachExplorerChildren(refreshedRoot, 'src', children)).toEqual([
      { ...refreshedRoot[0], children },
    ])
  })

  test('ignores a late folder response when the path is absent from the refreshed tree', () => {
    const refreshedRoot: FileNode[] = [{ name: 'docs', path: 'docs', isDir: true }]

    expect(attachExplorerChildren(refreshedRoot, 'src', [])).toEqual(refreshedRoot)
  })

  test('refreshes a level: adds and removes entries, keeps loaded subfolders and skips no-ops', () => {
    const file = (path: string): FileNode => ({
      name: path.split('/').at(-1) ?? path,
      path,
      isDir: false,
    })
    const dir = (path: string, children?: FileNode[]): FileNode => ({
      ...file(path),
      isDir: true,
      ...(children ? { children } : {}),
    })
    const tree = [dir('js', [dir('js/lib', [file('js/lib/a.js')])]), file('old.html')]

    const root = refreshExplorerLevel(tree, '', [dir('js'), file('carta.html')])
    expect(root).toEqual([tree[0]!, file('carta.html')])
    const nested = refreshExplorerLevel(root, 'js', [dir('js/lib'), file('js/menu-data.js')])
    expect(nested[0]?.children).toEqual([
      dir('js/lib', [file('js/lib/a.js')]),
      file('js/menu-data.js'),
    ])
    expect(refreshExplorerLevel(nested, '', [dir('js'), file('carta.html')])).toBe(nested)
    expect(refreshExplorerLevel(nested, 'js/lib', [file('js/lib/a.js')])).toBe(nested)
    expect(refreshExplorerLevel(nested, 'gone', [file('gone/x')])).toBe(nested)
  })

  test('loads expanded nested folders as their parent children arrive', () => {
    const expanded = { src: true, 'src/nested': true }
    const root: FileNode[] = [{ name: 'src', path: 'src', isDir: true }]
    expect(foldersToLoad(root, expanded)).toEqual(['src'])

    const withSrcChildren = attachExplorerChildren(root, 'src', [
      { name: 'nested', path: 'src/nested', isDir: true },
    ])
    expect(foldersToLoad(withSrcChildren, expanded)).toEqual(['src/nested'])

    const withNestedChildren = attachExplorerChildren(withSrcChildren, 'src/nested', [
      { name: 'index.ts', path: 'src/nested/index.ts', isDir: false },
    ])
    expect(foldersToLoad(withNestedChildren, expanded)).toEqual([])
  })
})

test('changes tree compacts folder chains without swallowing branching folders or root files', () => {
  const files = ['src/dashboard/app/a.ts', 'src/dashboard/app/nested/b.ts', 'README.md'].map(
    (path) => ({ path, status: 'M' as const, additions: 1, deletions: 1 }),
  )
  const tree = buildChangesTree(files)
  expect(tree.map((node) => node.name)).toEqual(['src/dashboard/app', 'README.md'])
  expect(tree[0]?.children.map((node) => node.name)).toEqual(['nested', 'a.ts'])
  expect(tree[0]?.children[0]?.children[0]?.file).toBe(files[1])
  expect(tree[1]?.file).toBe(files[2])
  expect(buildChangesTree([])).toEqual([])
})

test('name search preserves and expands an ancestor whose descendant matches', async () => {
  const { matchesExplorerName } = await import('./OrcaRightInspector')
  const parent: FileNode = {
    name: 'src',
    path: 'src',
    isDir: true,
    children: [{ name: 'needle.ts', path: 'src/needle.ts', isDir: false }],
  }
  expect(matchesExplorerName(parent, 'NEEDLE')).toBe(true)
  expect(matchesExplorerName(parent, 'absent')).toBe(false)
  expect(matchesExplorerName(parent, 'src')).toBe(true)
})

test('the inspector is absent only when the profile explicitly disables coding', () => {
  for (const codes of [false, true, null]) {
    const html = renderToStaticMarkup(
      createElement(OrcaRightInspector, {
        codes,
        currentProject: { id: 'p', name: 'Project', agents: [] } as unknown as ProjectItem,
        projects: [],
        onOpenDiff: () => {},
        onDiffRefresh: () => {},
        onOpenFile: () => {},
      }),
    )
    expect(html.includes('Files')).toBe(codes !== false)
    expect(html.includes('Diff')).toBe(codes !== false)
    expect(html.includes('History')).toBe(codes !== false)
    if (codes === false) expect(html).toBe('')
  }
})
