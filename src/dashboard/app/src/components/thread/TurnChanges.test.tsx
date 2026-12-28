import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { TurnCheck } from '../../api/chat'
import { TurnChanges, TurnCheckOutput } from './TurnChanges'

const row = (check?: TurnCheck) =>
  renderToStaticMarkup(
    createElement(TurnChanges, {
      sessionId: 's',
      projectId: 'p',
      turnId: 't',
      changes: { files: 1, state: 'applied', canRedo: false, check },
      onChanged: () => {},
    }),
  )

test('los tres estados de la prueba van en la fila, después de Undo', () => {
  const passed = row({ state: 'passed', command: 'go test ./...' })
  expect(passed.indexOf('Undo')).toBeLessThan(passed.indexOf('Checked'))
  expect(passed).toContain('title="go test ./..."')
  expect(row({ state: 'failed', command: 'make test' })).toContain('Failed')
  expect(row({ state: 'unverified', reason: 'timed out' })).toContain('timed out')
  expect(row({ state: 'unverified' })).toContain('Not checked')
  expect(row()).not.toContain('check')
})

test('con salida la prueba es un botón plegado', () => {
  expect(row({ state: 'failed', command: 'make', output: 'boom' })).toContain(
    'aria-expanded="false"',
  )
  expect(row({ state: 'failed', command: 'make', output: 'boom' })).not.toContain('boom')
  expect(row({ state: 'passed', command: 'make' })).not.toContain('aria-expanded')
})

test('la salida desplegada se muestra debajo', () => {
  expect(renderToStaticMarkup(createElement(TurnCheckOutput, { output: 'boom' }))).toContain('boom')
})
