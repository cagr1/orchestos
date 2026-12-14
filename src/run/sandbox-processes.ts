/**
 * Procesos de un sandbox de macOS, aunque hayan salido del grupo (`setsid`, `detached`). El sandbox se hereda y no se
 * puede cambiar, así que se reconocen preguntando al kernel por dos ficheros propios de la ejecución: solo sus
 * procesos pueden escribir `inside` y no `outside`. Los ajenos, con sandbox o sin él, no cumplen ambas cosas.
 */
import { dlopen, FFIType, ptr } from 'bun:ffi'

export interface SandboxMarks {
  /** Fichero existente cuya escritura de datos permite el perfil. */
  inside: string
  /** Fichero existente hermano que el perfil no permite. */
  outside: string
}

export interface SandboxProcesses {
  contains(pid: number): boolean
  /** Mata todo lo que siga dentro; `false` si no puede asegurarse que no quede nada. */
  sweep(): boolean
}

const FILTER_PATH = 1
const NO_REPORT = 0x40000000
const MAX_PIDS = 100_000
const ROUNDS = 20
const STOP_PASSES = 50

function loadSystem() {
  // `sandbox_check` es variádica: en arm64 la ruta viaja por la pila, así que se rellenan los registros libres.
  const padding = process.arch === 'arm64' ? 5 : 0
  const { symbols } = dlopen('/usr/lib/libSystem.B.dylib', {
    sandbox_check: {
      args: [
        FFIType.i32,
        FFIType.ptr,
        FFIType.i32,
        ...Array<FFIType>(padding).fill(FFIType.u64),
        FFIType.ptr,
      ],
      returns: FFIType.i32,
    },
    proc_listallpids: { args: [FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
  })
  const check = symbols.sandbox_check as unknown as (...args: unknown[]) => number
  const operation = Buffer.from('file-write-data\0')
  const buffer = new Int32Array(MAX_PIDS)
  return {
    check: (pid: number, path: Buffer) =>
      check(pid, ptr(operation), FILTER_PATH | NO_REPORT, ...Array(padding).fill(0), ptr(path)),
    pids(): number[] | null {
      const count = symbols.proc_listallpids(ptr(buffer), buffer.byteLength)
      return count > 0 && count < MAX_PIDS ? Array.from(buffer.subarray(0, count)) : null
    },
  }
}

type SystemApi = Pick<ReturnType<typeof loadSystem>, 'check' | 'pids'>
let system: SystemApi | undefined

function send(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal)
  } catch {
    // Ya no existe; si siguiera vivo, el siguiente barrido lo encuentra y falla.
  }
}

export function openSandboxProcesses(
  marks: SandboxMarks,
  api?: SystemApi,
): SandboxProcesses | null {
  try {
    api ??= system ??= loadSystem()
  } catch {
    return null
  }
  const { check, pids } = api
  const inside = Buffer.from(`${marks.inside}\0`)
  const outside = Buffer.from(`${marks.outside}\0`)
  const contains = (pid: number) =>
    pid > 1 && pid !== process.pid && check(pid, inside) === 0 && check(pid, outside) === 1
  const members = () => pids()?.filter(contains) ?? null

  return {
    contains,
    sweep() {
      for (let round = 0; round < ROUNDS; round++) {
        // Primero se congelan todos, para que ninguno siga creando hijos mientras se matan.
        const stopped = new Set<number>()
        for (let pass = 0; pass < STOP_PASSES; pass++) {
          const found = members()
          if (!found) {
            // Sin lista no se sabe si hay más; los ya congelados no pueden quedar suspendidos.
            // macOS no ofrece señal atómica por identidad: entre `contains` y `kill` queda una ventana mínima.
            for (const pid of stopped) if (contains(pid)) send(pid, 'SIGKILL')
            return false
          }
          const fresh = found.filter((pid) => !stopped.has(pid))
          if (!fresh.length) break
          for (const pid of fresh) {
            send(pid, 'SIGSTOP')
            stopped.add(pid)
          }
        }
        if (!stopped.size) return true
        for (const pid of stopped) if (contains(pid)) send(pid, 'SIGKILL')
        Bun.sleepSync(10)
      }
      return members()?.length === 0
    },
  }
}
