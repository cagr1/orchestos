import { expect, test } from 'bun:test'
import { groupServers } from './DevServersEntry'

test('USO.111 groups servers by project: current first, then list order, unknown projects out', () => {
  const server = (id: string, project: string) => ({ id, project, command: 'dev', code: null })
  const projects = [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
    { id: 'c', name: 'C' },
    { id: 'idle', name: 'Idle' },
  ]
  const groups = groupServers(
    [server('1', 'a'), server('2', 'gone'), server('3', 'c'), server('4', 'b')],
    'c',
    projects,
  )
  expect(groups.map((group) => group.name)).toEqual(['C', 'A', 'B'])
  expect(groups.flatMap((group) => group.servers.map(({ id }) => id))).toEqual(['3', '1', '4'])
})
