import type { AgentIdleOptions } from '../../run/executors/agent-idle.ts'

export function idleTestClock() {
  let now = 0
  let expire: (() => void) | undefined
  const idleOptions: AgentIdleOptions = {
    warnMs: 300_000,
    recoverMs: 300_000,
    clock: {
      now: () => now,
      schedule(callback) {
        expire = callback
        return () => {
          if (expire === callback) expire = undefined
        }
      },
    },
  }
  return {
    idleOptions,
    expire() {
      if (!expire) throw new Error('The attempt has no idle timer')
      now += 300_000
      expire()
    },
  }
}

export function cliRecoveryProcess(output: string, hangs = false) {
  const ready = Promise.withResolvers<void>()
  const exited = Promise.withResolvers<number>()
  const signals: string[] = []
  let stdout: ReadableStreamDefaultController<Uint8Array>
  let sent = false
  let prompt = ''
  const proc = {
    stdin: {
      write(input: string) {
        prompt += input
      },
      end() {},
    },
    stdout: new ReadableStream<Uint8Array>(
      {
        start(controller) {
          stdout = controller
        },
        pull(controller) {
          if (sent) {
            ready.resolve()
            return
          }
          sent = true
          controller.enqueue(new TextEncoder().encode(output))
          if (!hangs) {
            controller.close()
            exited.resolve(0)
            ready.resolve()
          }
        },
      },
      { highWaterMark: 0 },
    ),
    stderr: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.close()
      },
    }),
    exited: exited.promise,
    kill(signal: string) {
      signals.push(signal)
      stdout.close()
      exited.resolve(143)
    },
  }
  return { proc, ready: ready.promise, signals, prompt: () => prompt }
}

export function spawnRecoveryProcesses(...processes: ReturnType<typeof cliRecoveryProcess>[]) {
  const calls: { args: string[]; input?: Blob }[] = []
  Bun.spawn = ((args: string[], opts: { stdin?: Blob }) => {
    const process = processes[calls.length]
    if (!process) throw new Error('Unexpected retry')
    calls.push({ args: args.slice(1), input: opts.stdin })
    return process.proc
  }) as unknown as typeof Bun.spawn
  return calls
}
