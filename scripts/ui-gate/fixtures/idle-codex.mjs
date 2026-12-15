#!/usr/bin/env node
const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('codex-cli 0.0.0')
} else if (args[0] === 'login') {
  console.log('Logged in using ChatGPT')
} else if (args[0] === 'app-server') {
  const { createInterface } = await import('node:readline')
  const input = createInterface({ input: process.stdin })
  const send = (data) => console.log(JSON.stringify({ jsonrpc: '2.0', ...data }))
  const notify = (method, params) => send({ method, params })
  let commandTimer
  for await (const line of input) {
    const request = JSON.parse(line)
    if (request.id === undefined) continue
    const reply = (result) => send({ id: request.id, result })
    switch (request.method) {
      case 'thread/start':
        reply({ thread: { id: 'norte-idle-thread' } })
        break
      case 'turn/start': {
        const id = 'norte-idle-turn'
        const threadId = request.params.threadId
        reply({ turn: { id } })
        notify('turn/started', { threadId, turn: { id } })
        const params = {
          threadId,
          turnId: id,
          item: { id: 'command', type: 'commandExecution', command: 'fixture' },
        }
        notify('item/started', params)
        commandTimer = setTimeout(() => notify('item/completed', params), 2000)
        break
      }
      case 'turn/interrupt':
        clearTimeout(commandTimer)
        reply({})
        break
      default:
        reply({})
    }
  }
}
