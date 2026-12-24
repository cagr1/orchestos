import { describe, expect, test } from 'bun:test'
import {
  dockHeight,
  initialDockHeight,
  openWhenBelow,
  readTerminalDock,
  writeTerminalDock,
} from './terminal-dock'

function storage(initial?: string) {
  let value = initial ?? null
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next
    },
  }
}

describe('terminal dock', () => {
  test('recuerda sitio, alto y proyecto abierto', () => {
    const store = storage()
    writeTerminalDock(store, { below: true, height: 333, open: { a: true, b: false } })
    expect(readTerminalDock(store)).toEqual({ below: true, height: 333, open: { a: true } })
  })

  test('sin datos o con datos rotos arranca a la derecha', () => {
    const initial = { below: false, height: initialDockHeight, open: {} }
    for (const value of [undefined, '{', 'null', '3', '{"below":"yes","height":-4}'])
      expect(readTerminalDock(storage(value))).toEqual(initial)
    expect(readTerminalDock(undefined)).toEqual(initial)
  })

  test('al bajar sigue abierta la de otro proyecto que la tenía a la vista', () => {
    expect(
      openWhenBelow(
        'a',
        { a: true, b: true, c: false, d: true },
        { a: 'browser', b: 'terminal', c: 'terminal', d: 'files' },
      ),
    ).toEqual({ a: true, b: true })
  })

  test('el alto respeta la ventana sin bajar del mínimo', () => {
    expect(dockHeight(900, 800)).toBe(520)
    expect(dockHeight(40, 800)).toBe(120)
    expect(dockHeight(300, 200)).toBe(120)
  })
})
