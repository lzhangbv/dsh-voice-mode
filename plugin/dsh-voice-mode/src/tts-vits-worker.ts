/** Kokoro FP32 worker. It accepts init, synth and close messages over Node IPC. */
import { sanitizeForTts } from './segmenter.ts'

interface NativeTts {
  generate(input: { text: string; generationConfig: unknown }): { samples: Float32Array; sampleRate: number }
  free(): void
}

interface NativeSherpa {
  OfflineTts: new (config: Record<string, unknown>) => NativeTts
  GenerationConfig: new (opts: Record<string, unknown>) => unknown
}

let cachedNativeSherpa: NativeSherpa | null = null
async function loadNativeSherpa(): Promise<NativeSherpa> {
  if (cachedNativeSherpa) return cachedNativeSherpa
  const mod = await import('sherpa-onnx-node')
  const resolved = ((mod as unknown as { default?: unknown }).default ?? mod) as NativeSherpa
  if (!resolved || typeof resolved.OfflineTts !== 'function') {
    throw new Error('sherpa-onnx-node native addon is unavailable on this platform')
  }
  cachedNativeSherpa = resolved
  return resolved
}

const send = (msg: Record<string, unknown>): void => {
  if (typeof process.send === 'function') process.send(msg)
}

let nativeTts: NativeTts | null = null
let initPaths: Record<string, string> = {}

async function createEngine(): Promise<void> {
  const { OfflineTts } = await loadNativeSherpa()
  nativeTts = new OfflineTts({
    model: {
      kokoro: {
        model: initPaths.model,
        voices: initPaths.voices,
        tokens: initPaths.tokens,
        dataDir: initPaths.dataDir,
        lexicon: initPaths.lexicon,
      },
      // 2 线程：留核给主进程的 ASR 解码（4 线程满核会饿死识别，
      // 打断后定稿等待分钟级；2 线程 RTF≈1 仍实时）。
      numThreads: 2,
      debug: 0,
      provider: 'cpu',
    },
    // 中文数字/日期/电话规范化：阿拉伯数字按中文读。
    ruleFsts: [initPaths.date, initPaths.phone, initPaths.number].filter(Boolean).join(','),
    maxNumSentences: 1,
  })
}

function reply(id: unknown, payload: Record<string, unknown>): void {
  send({ id: typeof id === 'number' ? id : 0, ...payload })
}

async function handleMessage(msg: Record<string, unknown>): Promise<void> {
  try {
    if (msg.type === 'init') {
      initPaths = msg.paths as Record<string, string>
      await createEngine()
      reply(msg.id, { ok: true })
      return
    }
    if (msg.type === 'synth') {
      // 剥离 emoji/特殊符号（本地引擎词表不认识，逐字打 "Unknown token" 噪音）；
      // "1. 2."式编号消毒：数字后接 ASCII 句点改为顿号；
      // 再兜底剔除会被英文念出的 markdown 噪声字符（试听等不经分句器的路径）。
      const text = sanitizeForTts(
        String(msg.text ?? '')
          .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}]/gu, ' ')
          // I12：仅把列表编号 "1. xxx" 改为顿号，避免破坏小数/版本号/IP（如 3.14、0.7.39、127.0.0.1）。
          .replace(/(\d)[.．](?!\d)\s*/g, '$1、'),
      )
      if (!text.trim()) {
        // 清洗后为空（纯 emoji/符号段）：回 0.2s 静音，避免引擎报
        // "Failed to convert '' to token IDs" 噪音（队列继续、该句无声）。
        const sr = 24000
        reply(msg.id, {
          ok: true,
          sampleRate: sr,
          samples: Buffer.alloc(Math.floor(sr * 0.2) * 4).toString('base64'),
        })
        return
      }
      const sid = Number(msg.sid ?? 0)
      const speed = Number(msg.speed ?? 1)
      if (!nativeTts) {
        reply(msg.id, { ok: false, error: 'tts child not initialized' })
        return
      }
      const { GenerationConfig } = await loadNativeSherpa()
      const gc = new GenerationConfig({ sid, speed, silenceScale: 0.2 })
      const audio = nativeTts.generate({ text, generationConfig: gc })
      // 本环境 fork IPC 为 JSON 序列化（Buffer/ArrayBuffer 会被降级成对象）——
      // 用 base64 字符串传输样本（帧约数百 KB，开销可忽略）。
      const buf = Buffer.from(audio.samples.buffer, audio.samples.byteOffset, audio.samples.byteLength)
      reply(msg.id, { ok: true, sampleRate: audio.sampleRate, samples: buf.toString('base64') })
      return
    }
    if (msg.type === 'close') {
      try {
        nativeTts?.free()
      } catch {
        // ignore
      }
      nativeTts = null
      reply(msg.id, { ok: true })
      return
    }
    reply(msg.id, { ok: false, error: `unknown message type: ${String(msg.type)}` })
  } catch (e) {
    reply(typeof msg?.id === 'number' ? msg.id : 0, { ok: false, error: String(e) })
  }
}

let msgChain: Promise<void> = Promise.resolve()
process.on('message', (msg: Record<string, unknown>) => {
  msgChain = msgChain.then(() => handleMessage(msg))
})
