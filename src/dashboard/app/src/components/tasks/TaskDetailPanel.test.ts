import { expect, test } from 'bun:test'
import { splitShots } from './TaskDetailPanel'

const shot = (name: string) => ({ name, url: `/${name}` })
const names = (shots: Array<{ name: string }>) => shots.map(({ name }) => name)

test('la captura de un fallo va con su fallo y no se repite en la galería', () => {
  const { owned, rest } = splitShots({
    screenshots: ['home-390.png', 'scenario-1-2.png', 'click-1.png', 'click-2.png'].map(shot),
    scenarios: [
      { title: 'Menu', status: 'fail', detail: '', shot: 'scenario-1-2.png' },
      { title: 'Home', status: 'pass', detail: 'ok' },
    ],
    deadClicks: [{ page: '/', width: 390, label: 'Menu', shot: 'click-1.png' }],
  })
  expect(names(owned)).toEqual(['scenario-1-2.png', 'click-1.png'])
  expect(names(rest)).toEqual(['home-390.png', 'click-2.png'])
})

test('sin fallos, todas quedan en la galería', () => {
  expect(names(splitShots({ screenshots: [shot('home-390.png')] }).rest)).toEqual(['home-390.png'])
})
