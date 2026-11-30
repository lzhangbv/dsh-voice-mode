import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { redactSecrets } from './redact.ts'
import type { AsrModel } from './voice-defaults.ts'

export const QWEN_ASR_CHECKPOINTS = {
  'qwen3-asr': {
    repo: 'mlx-community/Qwen3-ASR-0.6B-8bit',
    revision: '89e96d92ba34aca20b3e29fb10cc284097d1219f',
  },
  'qwen3-asr-1.7b': {
    repo: 'mlx-community/Qwen3-ASR-1.7B-8bit',
    revision: 'a8379a2e2f9e313c9292cdf1af4055ab56d50d55',
  },
} satisfies Record<AsrModel, { repo: string; revision: string }>

function findUv(): string | undefined {
  const paths = [
    ...(process.env.PATH ?? '').split(delimiter).filter((dir) => dir.startsWith('/')),
    join(homedir(), '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ]
  return paths.map((dir) => join(dir, 'uv')).find((file) => {
    try {
      accessSync(file, constants.X_OK)
      return true
    } catch {
      return false
    }
  })
}

type QwenState = 'unsupported' | 'missing-uv' | 'idle' | 'loading' | 'ready' | 'error'
type PendingDecode = { resolve: (text: string) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }

export interface QwenStream {
  id: number
  worker?: ChildProcessWithoutNullStreams
  sentChunks: number
}

export interface QwenAsr {
  state(): QwenState
  prepare(retry?: boolean): Promise<boolean>
  createStream(): QwenStream
  decode(stream: QwenStream, chunks: readonly Float32Array[], final: boolean): Promise<string>
  retranscribe(chunks: readonly Float32Array[], timeoutMs: number): Promise<string>
  freeStream(stream: QwenStream): void
  dispose(): void
}

export function createQwenAsr(model: AsrModel): QwenAsr {
  const { repo, revision } = QWEN_ASR_CHECKPOINTS[model]
  const supported = process.platform === 'darwin' && process.arch === 'arm64'
  let status: QwenState = supported ? 'idle' : 'unsupported'
  let disposed = false
  let child: ChildProcessWithoutNullStreams | undefined
  let startup: Promise<boolean> | undefined
  let stopWorker: ((error: Error) => void) | undefined
  let nextId = 0
  let nextStream = 0
  let retryAfter = 0
  const pending = new Map<number, PendingDecode>()

  const prepare = (retry = false): Promise<boolean> => {
    if (disposed || !supported) return Promise.resolve(false)
    if (startup) return startup
    if (status === 'ready') return Promise.resolve(true)
    if (!retry && status === 'error' && Date.now() < retryAfter) return Promise.resolve(false)
    const uv = findUv()
    if (!uv) {
      status = 'missing-uv'
      return Promise.resolve(false)
    }
    status = 'loading'
    const scriptPath = fileURLToPath(new URL('../scripts/qwen-asr.py', import.meta.url))
    const worker = spawn(uv, ['run', '--no-project', '--script', scriptPath, repo, revision], {
      env: { ...process.env, HF_HUB_DISABLE_TELEMETRY: '1', HF_HUB_DISABLE_IMPLICIT_TOKEN: '1', PYTHONUNBUFFERED: '1' },
    })
    child = worker
    let diagnostics = ''
    worker.stderr.setEncoding('utf8').on('data', (line: string) => {
      diagnostics = (diagnostics + line).slice(-2048)
    })
    const lines = createInterface({ input: worker.stdout })
    let settleStartup!: (ok: boolean) => void
    startup = new Promise<boolean>((resolve) => { settleStartup = resolve })
    const timeout = setTimeout(() => terminate(new Error('Qwen3-ASR model startup timed out')), 300000)
    const terminate = (error: Error): void => {
      if (child !== worker) return
      child = undefined
      startup = undefined
      stopWorker = undefined
      status = 'error'
      retryAfter = Date.now() + 60000
      clearTimeout(timeout)
      lines.close()
      worker.stdin.destroy()
      worker.kill()
      settleStartup(false)
      for (const request of pending.values()) {
        clearTimeout(request.timer)
        request.reject(error)
      }
      pending.clear()
      if (!disposed) console.warn(`[dsh-voice-mode] ${model}: ` + redactSecrets(error.message + '\n' + diagnostics.trim()))
    }
    stopWorker = terminate
    worker.on('error', terminate)
    worker.on('close', () => terminate(new Error('Qwen3-ASR worker exited')))
    worker.stdin.on('error', terminate)
    lines.on('line', (line) => {
      if (child !== worker) return
      let message: { ready?: boolean; id?: number; text?: string }
      try {
        message = JSON.parse(line)
      } catch {
        terminate(new Error('Invalid Qwen3-ASR worker response'))
        return
      }
      if (message.ready === true && status === 'loading') {
        clearTimeout(timeout)
        startup = undefined
        status = 'ready'
        settleStartup(true)
      } else if (typeof message.id === 'number') {
        const request = pending.get(message.id)
        if (!request) return
        pending.delete(message.id)
        clearTimeout(request.timer)
        if (typeof message.text === 'string') request.resolve(message.text)
        else request.reject(new Error('Qwen3-ASR inference failed'))
      }
    })
    return startup
  }

  const request = (op: 'feed' | 'finish' | 'retranscribe', chunks: readonly Float32Array[], stream?: number, timeoutMs = 18000): Promise<string> => {
    const worker = child
    if (!worker || status !== 'ready') return Promise.reject(new Error('Qwen3-ASR is not ready'))
    const pcm = Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)))
    const id = ++nextId
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        stopWorker?.(new Error(`Qwen3-ASR ${op} timed out`))
        // Recover the next utterance after an inference timeout. The model is already cached.
        retryAfter = 0
      }, timeoutMs)
      pending.set(id, { resolve, reject, timer })
      worker.stdin.write(JSON.stringify({ id, stream, op, pcm: pcm.toString('base64') }) + '\n')
    })
  }

  return {
    state: () => status === 'idle' || status === 'missing-uv' ? (findUv() ? 'idle' : 'missing-uv') : status,
    prepare,
    createStream: () => ({ id: ++nextStream, sentChunks: 0 }),
    decode: async (stream, chunks, final) => {
      const worker = child
      if (!worker || status !== 'ready') throw new Error('Qwen3-ASR is not ready')
      if (stream.worker !== worker) {
        stream.worker = worker
        stream.sentChunks = 0
      }
      try {
        const text = await request(final ? 'finish' : 'feed', chunks.slice(stream.sentChunks), stream.id)
        stream.sentChunks = chunks.length
        if (final) stream.worker = undefined
        return text
      } catch (error) {
        // The worker drops a failed stream. Replay its audio on the next request.
        stream.sentChunks = 0
        throw error
      }
    },
    retranscribe: (chunks, timeoutMs) => request('retranscribe', chunks, undefined, timeoutMs),
    freeStream: (stream) => {
      if (child && stream.worker === child) {
        child.stdin.write(JSON.stringify({ stream: stream.id, op: 'drop' }) + '\n')
        stream.worker = undefined
      }
    },
    dispose: () => {
      disposed = true
      stopWorker?.(new Error('Qwen3-ASR worker disposed'))
    },
  }
}
