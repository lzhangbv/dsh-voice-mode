/**
 * Qwen3-ASR 的流式解码和可选整段复识均在 MLX 子进程运行。
 * 宿主负责增量 PCM 协议、段生命周期以及独立的 Silero VAD。
 */
import { statSync } from 'node:fs'
import { redactSecrets } from './redact.ts'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import sherpa_onnx from 'sherpa-onnx'
import { createQwenAsr, QWEN_ASR_CHECKPOINTS, type QwenAsr, type QwenStream } from './qwen-asr.ts'
import { ASR_MODELS, DEFAULT_ASR_MODEL, type AsrModel } from './voice-defaults.ts'

interface SherpaVad {
  acceptWaveform(samples: Float32Array): void
  /** 帧级实时检测状态：当前是否正在检测到语音（打断根治用，比 RMS 能量能区分语音/噪声）。 */
  isDetected(): boolean
  isEmpty(): boolean
  front(): { samples: Float32Array; start: number }
  pop(): void
  clear(): void
  reset(): void
  free(): void
}
const { createVad } = sherpa_onnx as unknown as {
  createVad(config: Record<string, unknown>): SherpaVad
}

import { ensureModelFile, validateModelHost, HOST_PRIMARY, type ModelFileSpec } from './models.ts'

/** P2-1 Silero VAD 模型：官方 sherpa 文档下载源（csukuangfj/vad，~2MB）。 */
export const VAD_REPO = 'csukuangfj/vad'
const VAD_FILES: ModelFileSpec[] = [
  { file: 'silero_vad.onnx', sha256: 'a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28' },
]

export interface AsrRuntimeOptions {
  cacheDir: string
  /** 模型上游 host getter（下载期读最新设置；为空用默认源）。 */
  modelHost: () => string
  /** 主识别模型由语音会话固定，切换设置后下次进入生效。 */
  asrModel?: () => AsrModel
  /** 在句末使用同一模型复识完整音频。 */
  retranscribe: () => boolean
  /** 断句静音阈值（getter 实时读设置，毫秒）：驱动端点 VAD 的 minSilenceDuration。 */
  silenceMs: () => number
  /** 是否允许白名单之外的模型下载源（默认关；仅 https，供应链校验）。 */
  allowCustomHost: boolean
  /** 状态广播（SSE）：{kind:'asr-progress'|'asr-ready', ...} */
  broadcast: (event: string, payload: unknown) => void
  /** 批 7N（ADR-0006）：打断方式（getter 实时读设置）。manual 模式下需 manualPressed=true
   *  才允许 feed 进入 ASR 流；auto 模式忽略 manualPressed。外放自打断根治：
   *  manual = 用户按住 mic/Ctrl 才视为在说话。批 7O：detect 取值仅透传，
   *  host 侧闸门仍只判 === 'manual'（detect 的运行时降级由客户端第一级探测决定）。 */
  bargeInMode: () => 'auto' | 'manual' | 'detect'
  /** 转写文本出口改写（中间结果与定稿；isFinal=false 时不累加命中计数防膨胀）；缺省不改。 */
  replaceText?: (text: string, isFinal?: boolean) => string
}

interface AsrTranscript {
  text: string
  speechConfirmed?: boolean
}

export interface AsrRuntime {
  /**
   * 处理一段 PCM：final=false 返回 partial；final=true 返回定稿并销毁该段流。
   * offset：本包在段内的绝对样本起始索引（P1-4 增量上行；缺省 0 = 全量上传，
   * 与旧客户端兼容——host 始终只喂 [offset, offset+len) 中尚未喂过的部分）。
   * manualPressed（批 7N/ADR-0006）：manual 模式下必须为 true 才入流；
   * auto 模式忽略。未传视为 false（默认 deny，manual 模式默认拒收）。
   */
  feed(
    sessionId: string,
    samples: Float32Array,
    final: boolean,
    offset?: number,
    /** 客户端段身份（epoch = segmentEpoch 快照；旧世代请求被忽略/清理）。 */
    epoch?: number,
    /** 批 7N：manual 模式下用户是否按住 mic/Ctrl。auto 模式忽略。 */
    manualPressed?: boolean,
  ): Promise<AsrTranscript & { loading?: boolean; endpoint?: boolean; isSpeech?: boolean }>
  /** 播放期打断检测通道（vadOnly）：AI 朗读中客户端常规 partial 断流，
   *  此方法只喂独立检测 VAD（不进 ASR 流、不碰端点 VAD），返回帧级 isSpeech。 */
  detect(sessionId: string, samples: Float32Array, playbackEpoch?: number): Promise<{ isSpeech: boolean }>
  /** 丢弃某会话的进行中段（语音模式退出/被打断时）。 */
  reset(sessionId: string): void
  /** 释放 runtime（清定时器 + 全部段）；插件卸载时调用。 */
  dispose(): void
  /** 模型实时状态（设置面板轮询；含下载进度/就绪/失败退避倒计时）。 */
  modelStatus(): ModelsStatus
  /** 手动重试下载（镜像切换/失败后）：清失败退避并触发对应模型 ensure。 */
  retryModel(kind: 'asr' | 'vad' | 'qwen', qwenModel?: AsrModel): Promise<boolean>
  /** 会话切换后释放不用的 Qwen 模型及其 MLX 进程。 */
  releaseUnusedQwen(model: AsrModel): void
  /** 语音会话开始前有界预热所选 ASR。 */
  warmupAsr(model: AsrModel): Promise<void>
}

/** 模型状态返回（/voice-mode/models/status 载荷）。 */
interface QwenModelStatus {
  repo: string
  state: ReturnType<QwenAsr['state']>
}
export interface ModelsStatus {
  asr: QwenModelStatus & { ready: boolean }
  /** 原客户端状态入口，指向 0.6B。 */
  qwen: QwenModelStatus
  qwenModels: Record<AsrModel, QwenModelStatus>
  vad: { repo: string; ready: boolean; size: number; failLatchMs: number }
  /** 正在下载的文件与百分比（最近一次 asr-progress 值）。 */
  progress: { file: string; percent: number } | null
}

/** PCM f32 LE 载荷 -> Float32Array（校验长度对齐）。 */
export function pcmToSamples(buf: Buffer): Float32Array | null {
  // 0 长度留给增量定稿（final=1 空包）由调用方构造空样本；此处仍拒非法对齐。
  if (buf.length % 4 !== 0) return null
  // 独立对齐拷贝：避免 buf.byteOffset % 4 !== 0 抛 RangeError、避免原地修改调用方 Buffer 或 pin 8KB slab。
  const len = buf.length / 4
  const out = new Float32Array(len)
  if (buf.byteOffset % 4 === 0) {
    out.set(new Float32Array(buf.buffer, buf.byteOffset, len))
  } else {
    const aligned = Buffer.from(buf)
    out.set(new Float32Array(aligned.buffer, aligned.byteOffset, len))
  }
  // A1 审计 Minor：只验对齐不验内容。NaN/Inf 会污染 VAD 门限与解码器状态
  //（客户端已清洗，但宿主不能假设调用方可信——本机任何进程都能 POST /asr）。
  let bad = 0
  for (let i = 0; i < out.length; i++) {
    if (!Number.isFinite(out[i])) {
      out[i] = 0
      bad++
    }
  }
  if (bad > 0) console.warn(`[dsh-voice-mode] pcm contained ${bad} non-finite sample(s); coerced to 0`)
  return out
}

/**
 * /asr 单次请求体积上限：4MB 约为 64s f32 PCM；增量语义下单包 ≤300ms≈19KB、
 * 旧客户端全量 ≤30s 段 1.92MB，均不命中；超限 413（防无界内存累积）。
 */
const MAX_ASR_BYTES = 4 * 1024 * 1024
/** host 段空闲回收阈值：页面崩溃/断电后 90s 无活动即清（防 stream/vad 悬挂）。 */
const SEGMENT_IDLE_MS = 90000

// --- P2-2/P2-3 端点确认窗口（host 语义自适应） ---
/** 静默期内「又开口」判别的 RMS 阈值（续说 → 取消待确认端点）。 */
const VAD_CONTINUE_RMS = 0.02
/** 确认窗口：列举连词结尾多等（「然后/还有/以及/并且…」）；长句给缓冲防句内小停顿误切；
 *  短句也给最小 200ms 窗口防「自然换气停顿 ≥silenceMs」即切段（B5 主因候选 1）。 */
const CONFIRM_CONJUNCTION_MS = 800
const CONFIRM_LONG_SENTENCE_MS = 350
const CONFIRM_LONG_SENTENCE_S = 8
const CONFIRM_MIN_MS = 200
/** 列举连词 / 延续词（结尾匹配 → 升档多等，语义端点提示，本地启发式）。
 * 疑问/终止收尾无需处理：默认端点路径（VAD 段完成即端点）已是最快，
 * 语义提示只在「要更慢」的方向上生效（连词/长句）。 */
export const CONJUNCTION_TAIL = /(然后|还有|以及|并且|而且|此外|再说|接着|然后呢|比方说|比如说|比如|例如|等等|或者|或是|还有呢)$/

/** P2-2/P2-3：VAD 段完成后的确认窗口（毫秒）；短句也保底 CONFIRM_MIN_MS（200ms）。
 * 导出供单测（语义判定）：连词结尾升档多等；长句给缓冲防句内小停顿误切；
 * 短句防「自然换气停顿 ≥silenceMs」即切段（B5 主因候选 1）。 */
export function endpointConfirmMs(text: string, spokenMs: number): number {
  const tail = text.trimEnd().replace(/[\p{P}\s]+$/u, '')
  if (CONJUNCTION_TAIL.test(tail)) return CONFIRM_CONJUNCTION_MS
  if (spokenMs > CONFIRM_LONG_SENTENCE_S * 1000) return CONFIRM_LONG_SENTENCE_MS
  return CONFIRM_MIN_MS
}
/** 静默增量 RMS（判断是否又开口续说）；导出供单测。 */
export function rmsOf(samples: Float32Array): number {
  if (samples.length === 0) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / samples.length)
}

export function createAsrRuntime(options: AsrRuntimeOptions): AsrRuntime {
  const { cacheDir, modelHost, broadcast, retranscribe, silenceMs, allowCustomHost, bargeInMode } = options
  const activeAsrModel = options.asrModel ?? (() => DEFAULT_ASR_MODEL)
  const qwenWorkers: Partial<Record<AsrModel, QwenAsr>> = {}
  const getQwen = (model: AsrModel): QwenAsr => qwenWorkers[model] ??= createQwenAsr(model)
  const releaseUnusedQwen = (model?: AsrModel): void => {
    for (const variant of ASR_MODELS) {
      if (variant === model) continue
      qwenWorkers[variant]?.dispose()
      delete qwenWorkers[variant]
    }
  }
  const qwenStatus = (model: AsrModel): QwenModelStatus => ({
    repo: QWEN_ASR_CHECKPOINTS[model].repo, state: getQwen(model).state(),
  })
  /** 设置面板实时进度：记录最近一次 asr-progress（VAD 下载）。 */
  let lastProgress: { file: string; percent: number } | null = null
  const localBroadcast = (event: string, payload: unknown): void => {
    if (event === 'asr-progress') lastProgress = payload as { file: string; percent: number }
    broadcast(event, payload)
  }
  const vadDir = join(cacheDir, VAD_REPO)
  /** 规范化模型源（下载期读最新设置；非法值回退官方源；白名单由 models.ts 强制）。 */
  const normalizedModelHost = (): string => validateModelHost(modelHost(), allowCustomHost) ?? HOST_PRIMARY
  /** 段对象（epoch = 客户端段身份）。 */
  interface Segment {
    qwen: { worker: QwenAsr; stream: QwenStream }
    fed: number
    vad: SherpaVad | null
    speechConfirmed: boolean
    /** P2-2：VAD 段完成后的待确认端点（仅语义需升档时存在）。 */
    pendingEndpoint: { at: number; confirmMs: number; textAtPending: string } | null
    /** 上次 partial 文本（P2-2 无新实词提前判完判据）。 */
    lastText: string
    /** 本段全量 PCM，用于恢复流或进行整段复识。 */
    allSamples: Float32Array[]
    /** 最近一次 feed 时刻（host 侧超时回收判定）。 */
    lastActivity: number
    /** WASM 句柄释放标记（幂等守卫：防 decode 让出/并发 reset/dispose 触发 double-free 或 UAF）。 */
    freed: boolean
  }
  const freeSegment = (s: Segment): void => {
    if (s.freed) return
    s.freed = true
    try {
      s.vad?.free?.()
    } catch {
      // ignore
    }
    s.qwen.worker.freeStream(s.qwen.stream)
  }
  /** 后台模型下载取消控制器：dispose 时中止在途下载（防热重载后台残留）。 */
  const dlAbort = new AbortController()
  /** 按 (sessionId, epoch) 串行化 feedRaw：防止 异步解码或 VAD 初始化 让出期间
   *  同段并发 partial/final 交错读写或释放同一 WASM stream。 */
  const segChains = new Map<string, Promise<void>>()
  const withSegLock = async <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = segChains.get(key) ?? Promise.resolve()
    let release!: () => void
    const next = new Promise<void>((r) => {
      release = r
    })
    const tail = prev.then(() => next)
    segChains.set(key, tail)
    await prev
    try {
      return await fn()
    } finally {
      release()
      if (segChains.get(key) === tail) segChains.delete(key)
    }
  }
  /** 进行中的段：sessionId -> epoch -> 段对象。改嵌套 Map（弃 sessionId#epoch 字符串拼接）：
   *  epoch 单调 + 按 sessionId 分组，天然消除「# 分隔符」与「前缀清理跨会话误清」两类边界。 */
  const segments = new Map<string, Map<number, Segment>>()
  /** 已定稿缓存：sessionId -> epoch -> 转写和语音判定。finalize 幂等 + 客户端对瞬时失败的
   *  final 重试时返回同文；同时作废「定稿后迟到 partial 重建幽灵段」。 */
  const finalized = new Map<string, Map<number, AsrTranscript>>()
  /** 定稿进行中：sessionId -> epoch -> 定稿结果。并发 final（客户端重试撞上首发
   *  定稿的 复识窗口）共享同一结果，防「首发已删段未缓存、重试重建空段」丢句。 */
  const finalizing = new Map<string, Map<number, Promise<AsrTranscript>>>()
  /** 会话 reset 代际（重入/打断递增）：在途 finalize 完成时据此判定是否还能写缓存，
   *  防「重入后 epoch 归零，撞上旧会话陈旧缓存条目返回错误文本」的重入冲突。 */
  const resetGen = new Map<string, number>()

  let disposed = false

  // --- P2-1 Silero VAD：独立懒下载（失败仅降级端点提示，不阻塞 ASR）。 ---
  let vadModelReady = false
  let vadLoading: Promise<string | null> | null = null
  /** 性能修复：VAD 下载失败退避（60s 内不重试）——否则源不可达时每拍 partial 都重试下载，增量识别被拖慢数百 ms。 */
  let vadFailAt = 0
  const ensureVadModel = async (): Promise<string | null> => {
    if (vadModelReady) return join(vadDir, VAD_FILES[0].file)
    if (Date.now() < vadFailAt) return null
    if (!vadLoading) {
      vadLoading = (async () => {
        for (const f of VAD_FILES) {
          if (!(await ensureModelFile({ repo: VAD_REPO, repoDir: vadDir, spec: f, primaryHost: normalizedModelHost(), allowCustomHost, broadcast: localBroadcast, signal: dlAbort.signal }))) {
            vadFailAt = Date.now() + 60000
            return null
          }
        }
        vadModelReady = true
        return join(vadDir, VAD_FILES[0].file)
      })().finally(() => {
        vadLoading = null
        lastProgress = null // I-13：成功/失败都清，否则设置面板永久显示「下载中 x%」遮蔽失败态
      })
    }
    return vadLoading
  }
  /** Silero VAD 实例工厂（端点 VAD 与检测 VAD 共用，threshold 可调）。 */
  const newVad = (vadPath: string, threshold = 0.5, minSilenceDuration = 0.5): SherpaVad =>
    createVad({
      sileroVad: {
        model: vadPath,
        threshold,
        minSilenceDuration,
        minSpeechDuration: 0.25,
        maxSpeechDuration: 20,
        windowSize: 512,
      },
      sampleRate: 16000,
      numThreads: 1,
      provider: 'cpu',
      debug: 0,
      bufferSizeInSeconds: 30,
    })
  /** 为会话惰性创建 Silero VAD（每段一次；模型缺失返回 null = 客户端静音兜底）。 */
  const ensureSessionVad = async (seg: Segment): Promise<SherpaVad | null> => {
    if (seg.freed || disposed) return null
    if (seg.vad) return seg.vad
    const vadPath = await ensureVadModel()
    if (!vadPath || seg.freed || disposed) return null
    if (seg.vad) return seg.vad
    // 端点 VAD 的静音阈值跟随设置（秒），用于判定是否说完；
    // 检测 VAD（打断）仍用短阈值 0.35 + 默认 0.5s，与断句解耦。
    seg.vad = newVad(vadPath, 0.5, silenceMs() / 1000)
    return seg.vad
  }
  /** 播放期检测通道 VAD 池：按会话独立实例（跨段纪元存活）。只喂 vadOnly 音频，
   *  不与端点 VAD 共享状态——朗读期回声/人声若混入端点 VAD 会污染断句判定。 */
  type PlaybackVad = { vad: SherpaVad; playbackEpoch?: number }
  const detectVads = new Map<string, PlaybackVad>()
  /** 检测 VAD 最近使用时刻（90s 清扫依据；reset/dispose 之外的生命周期兜底）。 */
  const detectVadLastUse = new Map<string, number>()
  const ensureDetectVad = async (sessionId: string): Promise<PlaybackVad | null> => {
    if (disposed) return null
    const existing = detectVads.get(sessionId)
    if (existing) return existing
    const vadPath = await ensureVadModel()
    if (!vadPath || disposed) return null
    const existingAfter = detectVads.get(sessionId)
    if (existingAfter) return existingAfter
    // 检测 VAD 更灵敏（0.35 vs 端点 0.5）：打断要抓轻声/正常音量的人声前沿，
    // 0.5 会让 VAD 闪烁（真→假→真），confirmMs 飙到 1~2.7s。端点 VAD 仍 0.5（断句保守）。
    const detector = { vad: newVad(vadPath, 0.35) }
    detectVads.set(sessionId, detector)
    return detector
  }

  const feedRaw = async (
    sessionId: string,
    samples: Float32Array,
    final: boolean,
    offset = 0,
    epoch = 0,
    manualPressed = false,
  ): ReturnType<AsrRuntime['feed']> => {
    // 批 7N（ADR-0006）：manual 模式下用户必须按住 mic/Ctrl 才允许 feed 入流。
    // 外放回声不会触发 VAD 自动打断，但常规 ASR 仍会拾取回声入段——所以 manual 模式
    // 默认拒绝未按住帧（防御性服务端守卫；客户端 asr.ts:handleAudio 已先做同样守卫）。
    // auto 模式不限制（保持原行为不变；不变量 I2 不动）。
    if (disposed || (bargeInMode() === 'manual' && !manualPressed)) {
      return { text: '' }
    }
    const myGen = resetGen.get(sessionId) ?? 0
    const qwen = getQwen(activeAsrModel())
    return withSegLock(`${sessionId}\u0000${epoch}`, async () => {
      if (disposed || (resetGen.get(sessionId) ?? 0) !== myGen) return { text: '' }
      // 幂等守卫：该 epoch 已定稿（客户端对瞬时失败的 final 重试 / 定稿后迟到 partial）→
      // 返回缓存文本、不重建流。
      const finMap = finalized.get(sessionId)
      const cached = finMap?.get(epoch)
      if (cached !== undefined) return cached
      // 并发 final 守卫前置：同 epoch 已在定稿时立刻复用（避免再重建段或重复解码）。
      const existingInflight = finalizing.get(sessionId)?.get(epoch)
      if (final && existingInflight) return existingInflight
      void qwen.prepare()
      const state = qwen.state()
      if (state === 'loading') return { text: '', loading: true }
      if (state !== 'ready') throw new Error(`Qwen3-ASR unavailable (${state})`)
      let sessSegs = segments.get(sessionId)
      if (!sessSegs) {
        sessSegs = new Map<number, Segment>()
        segments.set(sessionId, sessSegs)
      }
      let seg = sessSegs.get(epoch)
      if (!seg) {
        if (samples.length === 0 && final) return { text: '' }
        seg = {
          qwen: { worker: qwen, stream: qwen.createStream() },
          fed: 0, vad: null, speechConfirmed: false, pendingEndpoint: null, lastText: '',
          allSamples: [], lastActivity: Date.now(), freed: false,
        }
        sessSegs.set(epoch, seg)
      }
      seg.lastActivity = Date.now()
      // P1-4 增量上行：samples 为从 offset 开始的段内切片；只喂尚未喂过的部分
      // （兼容旧客户端 offset=0 全量上传；若 final 且无新数据，仅补尾垫）。
      let endpoint = false
      let text = ''
      const qwenStream = seg.qwen
      // 打断根治阶段一：Silero VAD 帧级检测结果（仅非 final 时有意义，VAD 缺失时为 undefined）。
      let isSpeech: boolean | undefined
      if (offset + samples.length > seg.fed) {
        const skip = Math.max(seg.fed - offset, 0)
        const inc = samples.subarray(skip)
        if (seg.freed || disposed) return { text: '' }
        seg.fed = offset + samples.length
        // 保留 16 kHz PCM，用于流丢失后恢复 Qwen，以及可选的同模型复识。
        if (seg.fed <= 16000 * 60) seg.allSamples.push(inc)
        let qwenFailure: unknown
        if (!final) {
          try {
            text = await qwenStream.worker.decode(qwenStream.stream, seg.allSamples, false)
            seg.lastText = text
          } catch (error) {
            qwenFailure = error
          }
        }
        if (seg.freed || disposed) return { text: '' }
        // P2-1/P2-2：同一增量喂 Silero VAD；完整说话段（静音 ≥ 0.5s）完成 → 端点判定。
        // P2-2/P2-3 语义确认窗口：短句保底 CONFIRM_MIN_MS（200ms）；长句 350ms；列举连词结尾升档 800ms。
        // 待确认期间「又开口（RMS 续说）」取消端点；达到 confirmMs 才判完成（不再用 CONFIRM_MIN_MS 短路升档窗口）。
        // 定稿也检查尚未上传的尾部。末包才到时使用已预热的 VAD，避免为一次定稿等待模型下载。
        if (!final || seg.vad || vadModelReady) {
          const vad = await ensureSessionVad(seg)
          if (seg.freed || disposed) return { text: '' }
          if (vad) {
            // 1) 确认窗口内的次批增量：先判续说/到点。
            if (!final && seg.pendingEndpoint) {
              const now = Date.now()
              const rms = rmsOf(inc)
              if (rms > VAD_CONTINUE_RMS) {
                seg.pendingEndpoint = null // 又开口/续说：取消端点
              } else if (now - seg.pendingEndpoint.at >= seg.pendingEndpoint.confirmMs) {
                seg.pendingEndpoint = null
                endpoint = true
              }
            }
            // 2) 喂 VAD，检测新完整段。
            vad.acceptWaveform(inc)
            const detected = vad.isDetected()
            const completed = !vad.isEmpty()
            seg.speechConfirmed ||= detected || completed
            // 打断根治：isDetected() 为帧级实时「当前是否正在检测到语音」，
            // 随 partial 响应下行，客户端据此驱动打断（已取代 RMS 能量快路径）。
            if (!final) isSpeech = detected
            if (!final && completed) {
              // 取最后一段的语音时长（确认窗口伸缩依据）。
              let spokenMs = 0
              while (!vad.isEmpty()) {
                const sp = vad.front()
                spokenMs = (sp.samples.length / 16000) * 1000
                vad.pop()
              }
              const confirmMs = endpointConfirmMs(seg.lastText, spokenMs)
              if (confirmMs <= 0) {
                endpoint = true
              } else {
                seg.pendingEndpoint = { at: Date.now(), confirmMs, textAtPending: seg.lastText }
              }
            }
          }
        }
        if (qwenFailure) throw qwenFailure
      }
      if (!final) return { text, endpoint, isSpeech, speechConfirmed: seg.speechConfirmed }
      if (seg.freed || disposed) return { text: '' }
      // 并发 final 守卫：同 epoch 已在定稿 → 等待并复用其结果。
      const inflightMap = finalizing.get(sessionId)
      const inflightP = inflightMap?.get(epoch)
      if (inflightP) return inflightP
      // 同步摘除本段（先于 free）：否则 复识窗口内 reset()/dispose() 会遍历 segments
      // 对已 free 的 stream/vad 二次释放（WASM double-free Blocker）。
      sessSegs.delete(epoch)
      if (sessSegs.size === 0) segments.delete(sessionId)
      // 同一 worker 先收尾流式解码，再用可选的离线解码复识完整音频。
      // 定稿总等待预算 20s，给客户端 25s 的请求超时留余量。
      const useSecondPass = retranscribe()
      const finalizeP = (async (): Promise<string> => {
        const started = Date.now()
        const all = seg.allSamples
        try {
          const streamingText = await qwenStream.worker.decode(qwenStream.stream, all, true)
          const remainingMs = 20000 - (Date.now() - started)
          if (!useSecondPass || all.length === 0 || remainingMs <= 0 || disposed || (resetGen.get(sessionId) ?? 0) !== myGen) {
            return streamingText
          }
          try {
            const text = await qwenStream.worker.retranscribe(all, remainingMs)
            return text.trim() ? text : streamingText
          } catch (error) {
            console.warn('[dsh-voice-mode] Qwen3-ASR re-transcription failed: ' + redactSecrets(error))
            if (!disposed && (resetGen.get(sessionId) ?? 0) === myGen) {
              broadcast('asr-notice', { sessionId, code: 'retranscribe_failed' })
            }
            return streamingText
          }
        } finally {
          freeSegment(seg)
        }
      })().then((finalText) => {
        const transcript = { text: finalText, speechConfirmed: seg.speechConfirmed }
        if (disposed || (resetGen.get(sessionId) ?? 0) !== myGen) return transcript
        let fm = finalized.get(sessionId)
        if (!fm) {
          fm = new Map<number, AsrTranscript>()
          finalized.set(sessionId, fm)
        }
        fm.set(epoch, transcript)
        if (fm.size > 32) {
          const busy = finalizing.get(sessionId)
          for (const [k] of fm) {
            if (busy?.has(k)) continue
            fm.delete(k)
            break
          }
        }
        const ff = finalizing.get(sessionId)
        ff?.delete(epoch)
        if (ff && ff.size === 0) finalizing.delete(sessionId)
        return transcript
      }).catch((e) => {
        // I7 修复：与 .then 同口径校验代际——旧定稿在 reset+新会话 epoch=0 后抛错不得删新登记。
        if (disposed || (resetGen.get(sessionId) ?? 0) !== myGen) return { text: '' }
        const ff = finalizing.get(sessionId)
        ff?.delete(epoch)
        if (ff && ff.size === 0) finalizing.delete(sessionId)
        throw e // 客户端可全量重试；不把后端故障伪装为识别出的空句。
      })
      if (!inflightMap) {
        finalizing.set(sessionId, new Map<number, Promise<AsrTranscript>>())
      }
      finalizing.get(sessionId)!.set(epoch, finalizeP)
      return finalizeP
    })
  }

  // host 侧超时回收：无活动超 90s 的段（页面崩溃/断电/kill 后悬挂）清理，每 30s 扫一次。
  const sweep = (): void => {
    const now = Date.now()
    for (const [sid, sessSegs] of segments) {
      for (const [epoch, s] of sessSegs) {
        if (now - s.lastActivity > SEGMENT_IDLE_MS) {
          freeSegment(s)
          sessSegs.delete(epoch)
        }
      }
      if (sessSegs.size === 0) {
        segments.delete(sid)
        finalized.delete(sid) // 段全回收时一并清定稿缓存，防 finalized 随会话数增长
      }
    }
    // M1（Issue #15 审查 Minor）：孤立 sid 扫描。finalized/resetGen 此前只在
    // 「reset()/dispose()」时清理，而 reset 由 /toggle、/cancel 等主动路径触发——
    // 页面直接关闭/断电/kill 的会话永远不会 reset，其 finalized 缓存与 resetGen 代际
    // 条目永久驻留（每会话至多 32 条定稿文本 + 1 个数字）。宿主长命运行 +
    // 会话轮转下只增不消。此处按「segments 已无该 sid」判定孤立并回收。
    //
    // R2 验真轮（Important 回归修复）：判定必须同时排除 finalizing 在途定稿。
    // finalize 入口同步摘段（:581-582）后，整个 复识窗口（≤~21s）内
    // segments.has(sid) 恒为 false，而 finalizing 在 :654 同步登记、:641/:647/:762
    // （reset 内 delete(sessionId)）/ :798（clear()）清除——是精确的在途信号。若只判
    // segments，30s 一扫约 70% 概率落入窗口，resetGen.delete 使代际计数器可复用：
    // 进模式(gen=1)→首句定稿在途→sweep 删条目→barge-in（reset 后 gen 回到 1）→
    // 旧定稿写回守卫 1===1 通过(:626)→陈旧文本写入新会话 epoch 0 缓存→下一句 final
    // 缓存命中(:494)返回旧文本（autoSend 默认开，错文本可能直接发出）。修复前 gen
    // 单调递增，此路径本不可能命中。
    // finalized 一并删是安全的：定稿成功后的缓存只服务「客户端重试同一 final」
    // 与「迟到 partial 不重建幽灵段」两个短窗，而重试路径改用全量载荷
    // （asr.ts:694-698）会重建段并重新定稿，不会因缓存缺席而丢句。
    for (const sid of finalized.keys()) {
      if (segments.has(sid) || finalizing.has(sid)) continue
      finalized.delete(sid)
      // 注意：**不删 resetGen**——它是会话代际计数器，删除会让代际回落、单调性丢失，
      // 旧 epoch 可能与新会话撞号（A1 审计 Important）。生命周期跟随 reset/dispose。
    }
    // resetGen **不随 sweep 删除**：它是会话代际计数器，删掉会让代际回落到 0、单调性丢失，
    // 进而可能出现旧 epoch 与新会话撞号（A1 审计 Important）。生命周期跟随 dispose/会话结束。
    // 检测 VAD 清扫：会话 90s 无检测活动即释放（reset/dispose 之外的兜底，
    // 防切换会话/异常退出后旧会话检测 VAD 常驻——对抗审查 Important#4）。
    for (const [sid, at] of detectVadLastUse) {
      if (now - at > SEGMENT_IDLE_MS) {
        try {
          detectVads.get(sid)?.vad.free?.()
        } catch {
          // ignore
        }
        detectVads.delete(sid)
        detectVadLastUse.delete(sid)
      }
    }
  }
  const sweepTimer = setInterval(sweep, 30000)

  // 替换在文本出口统一套用：定稿缓存存原文，重试同一 final 时同样被改写；
  // 仅 final=true 累加命中计数，防 partial 高频刷屏把 onHit 膨胀 10–15 倍。
  const feed: AsrRuntime['feed'] = async (...args) => {
    const out = await feedRaw(...args)
    const isFinal = Boolean(args[2])
    return options.replaceText && out.text ? { ...out, text: options.replaceText(out.text, isFinal) } : out
  }

  return {
    feed,
    detect: async (sessionId, samples, playbackEpoch) => {
      // 打断根治：检测通道 fail-closed——VAD 模型缺失返回 false（不打断，
      // 客户端计数随之清零，防残留累计误触发）。
      const detector = await ensureDetectVad(sessionId)
      if (!detector || detectVads.get(sessionId) !== detector) return { isSpeech: false }
      const { vad } = detector
      if (playbackEpoch !== undefined && playbackEpoch !== detector.playbackEpoch) {
        if (detector.playbackEpoch !== undefined && playbackEpoch < detector.playbackEpoch) return { isSpeech: false }
        vad.reset()
        detector.playbackEpoch = playbackEpoch
      }
      detectVadLastUse.set(sessionId, Date.now())
      if (samples.length > 0) vad.acceptWaveform(samples)
      const speech = vad.isDetected()
      // 检测 VAD 只消费帧级状态：排空已完成段队列（sherpa 内部按段 malloc，
      // 不排空会随打断次数累积泄漏——对抗审查 Important#3）。
      while (!vad.isEmpty()) vad.pop()
      return { isSpeech: speech }
    },
    reset: (sessionId) => {
      // 清该会话全部世代的段（嵌套 Map 按 sessionId 整组回收）。
      const sessSegs = segments.get(sessionId)
      if (sessSegs) {
        for (const [, s] of sessSegs) {
          freeSegment(s)
        }
        segments.delete(sessionId)
      }
      finalized.delete(sessionId) // 会话重置：清定稿缓存（重入后 epoch 从 0 重新起算）
      resetGen.set(sessionId, (resetGen.get(sessionId) ?? 0) + 1) // 递增代际：作废在途定稿的缓存写回
      finalizing.delete(sessionId) // 清在途定稿登记（其 .then 靠代际守卫放弃缓存写回）
      // 打断根治：释放该会话检测通道 VAD（下次需要时惰性重建）。
      const dv = detectVads.get(sessionId)
      if (dv) {
        try {
          dv.vad.free?.()
        } catch {
          // ignore
        }
        detectVads.delete(sessionId)
      }
      detectVadLastUse.delete(sessionId)
    },
    dispose: () => {
      clearInterval(sweepTimer)
      dlAbort.abort(new Error('asr runtime disposed'))
      disposed = true
      releaseUnusedQwen()
      for (const [, sessSegs] of segments) {
        for (const [, s] of sessSegs) {
          freeSegment(s)
        }
      }
      segments.clear()
      finalized.clear()
      finalizing.clear()
      resetGen.clear()
      for (const [, dv] of detectVads) {
        try {
          dv.vad.free?.()
        } catch {
          // ignore
        }
      }
      detectVads.clear()
      detectVadLastUse.clear()
    },
    warmupAsr: async (model) => {
      if (disposed) return
      void ensureVadModel().catch(() => undefined)
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          getQwen(model).prepare(true),
          new Promise<void>((resolve) => { timeout = setTimeout(resolve, 5000) }),
        ])
      } finally {
        if (timeout) clearTimeout(timeout)
      }
    },
    releaseUnusedQwen,
    modelStatus: () => {
      const vadSize = (() => {
        try {
          return statSync(join(vadDir, VAD_FILES[0].file)).size
        } catch {
          return 0
        }
      })()
      const qwenModels = {
        'qwen3-asr': qwenStatus('qwen3-asr'),
        'qwen3-asr-1.7b': qwenStatus('qwen3-asr-1.7b'),
      }
      return {
        asr: { ...qwenModels[activeAsrModel()], ready: qwenModels[activeAsrModel()].state === 'ready' },
        qwen: qwenModels['qwen3-asr'],
        qwenModels,
        vad: {
          repo: VAD_REPO,
          ready: vadSize > 0,
          size: vadSize,
          failLatchMs: Math.max(0, vadFailAt - Date.now()),
        },
        progress: lastProgress,
      }
    },
    retryModel: async (kind, model) => {
      if (disposed) return false
      if (kind === 'vad') {
        vadFailAt = 0
        return !!(await ensureVadModel())
      }
      const qwen = getQwen(model ?? (kind === 'asr' ? activeAsrModel() : DEFAULT_ASR_MODEL))
      void qwen.prepare(true)
      const state = qwen.state()
      return state === 'loading' || state === 'ready'
    },
  }
}

/** JSON 响应：writeHead 显式写头（gzip 包装器只拦截 writeHead 路径；
 *  statusCode+setHeader+end 的隐式头会产出「gzip 头 + 明文 body」断链）。 */
const respondJson = (res: ServerResponse, status: number, payload: unknown): void => {
  if (res.writableEnded || res.destroyed) return
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(payload))
}

/** HTTP 助手：把一块 Buffer 作为 f32 PCM 载荷处理 /asr 请求。 */
export function handleAsrRequest(
  asr: AsrRuntime,
  activeSessionId: string | null,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const chunks: Buffer[] = []
  let received = 0
  let tooLarge = false
  req.on('error', () => {
    if (!res.writableEnded && !res.destroyed) res.destroy()
  })
  req.on('data', (c: Buffer) => {
    if (tooLarge) return
    received += c.length
    if (received > MAX_ASR_BYTES) {
      tooLarge = true
      req.pause?.()
      respondJson(res, 413, { code: 'payload_too_large', error: 'pcm payload too large' })
      req.resume?.()
      return
    }
    chunks.push(c)
  })
  req.on('end', () => {
    if (tooLarge) return
    // 校验会话归属：仅活跃语音会话可识别（防滥用/串流）；畸形 URL 返 400 不崩宿主。
    let url: URL
    try {
      url = new URL(req.url ?? '/', 'http://localhost')
    } catch {
      respondJson(res, 400, { code: 'bad_request', error: 'invalid url' })
      return
    }
    const sessionId = url.searchParams.get('sessionId') ?? ''
    const final = url.searchParams.get('final') === '1'
    const reset = url.searchParams.get('reset') === '1'
    const epochParam = url.searchParams.get('epoch')
    const epochN = Number(epochParam)
    const epochOK = epochParam === null || (Number.isFinite(epochN) && epochN >= 0 && Number.isInteger(epochN))
    // P1-4：本包在段内的绝对样本起始索引（缺省 0 = 全量上传，兼容旧客户端）。
    const offsetParam = url.searchParams.get('offset')
    // 修复：显式 offset 必须 有限 && >=0 && ≤ 段长逻辑上限（64s）。
    // 否则 1e300/Infinity 会把数位水位毒化：fed 被抬到天文数 → 本段后续增量永不喂入。
    const offsetOK =
      offsetParam === null ||
      (Number.isFinite(Number(offsetParam)) && Number(offsetParam) >= 0 && Number(offsetParam) <= MAX_ASR_BYTES / 4)
    if (!offsetOK) {
      respondJson(res, 400, { code: 'bad_request', error: 'invalid offset' })
      return
    }
    if (!epochOK) {
      respondJson(res, 400, { code: 'bad_request', error: 'invalid epoch' })
      return
    }
    const epoch = epochParam === null ? 0 : Math.floor(epochN)
    const offset = offsetParam === null ? 0 : Math.floor(Number(offsetParam))
    if (!sessionId || sessionId !== activeSessionId) {
      respondJson(res, 403, { code: 'unknown_session', error: 'not the active voice session' })
      return
    }
    // reset=1：丢弃该会话进行中的识别段并新建流（弃段/打断后的清场）。
    if (reset) {
      asr.reset(sessionId)
      respondJson(res, 200, { ok: true })
      return
    }
    const raw = Buffer.concat(chunks)
    // P1-4 增量定稿：全部样本已随 partial 上传时为「空 body + final=1」，
    // 只补尾垫返回定稿；空 + 非 final 仍按非法载荷 400。
    const samples = raw.length === 0 ? (final ? new Float32Array(0) : null) : pcmToSamples(raw)
    if (!samples) {
      respondJson(res, 400, { code: 'bad_request', error: 'invalid pcm payload' })
      return
    }
    // 打断根治：播放期检测通道（vadOnly=1）。AI 朗读中客户端常规 partial 断流
    // （自聊防护丢弃语音帧入段），此通道只喂独立检测 VAD 返回 isSpeech，
    // 不进 ASR 流、不碰端点 VAD——让「开口打断」在朗读中真实可用。
    if (url.searchParams.get('vadOnly') === '1') {
      const playbackParam = url.searchParams.get('playbackEpoch')
      const playbackEpoch = playbackParam === null ? undefined : Number(playbackParam)
      if (playbackEpoch !== undefined && (!Number.isSafeInteger(playbackEpoch) || playbackEpoch < 0)) {
        respondJson(res, 400, { code: 'bad_request', error: 'invalid playback epoch' })
        return
      }
      void asr
        .detect(sessionId, samples, playbackEpoch)
        .then((out) => {
          respondJson(res, 200, { isSpeech: out.isSpeech })
        })
        .catch((e: unknown) => {
          console.warn(`[dsh-voice-mode] asr detect failed: ${redactSecrets(e)}`)
          respondJson(res, 500, { code: 'internal', error: 'internal error' })
        })
      return
    }
    void asr
      .feed(sessionId, samples, final, offset, epoch, url.searchParams.get('manual') === '1')
      .then((out) => {
        if (out.loading) {
          respondJson(res, 202, { loading: true })
          return
        }
        // P2-1：透传 Silero VAD 端点提示（客户端收到即定稿）。
        // 打断根治阶段一：透传 VAD 帧级 isSpeech（undefined 不序列化，兼容旧客户端与无 VAD 信息路径）。
        const body: Record<string, unknown> = { text: out.text }
        if (out.endpoint) body.endpoint = true
        if (out.isSpeech !== undefined) body.isSpeech = out.isSpeech
        if (out.speechConfirmed !== undefined) body.speechConfirmed = out.speechConfirmed
        respondJson(res, 200, body)
      })
      .catch((e: unknown) => {
        console.warn(`[dsh-voice-mode] asr decode failed: ${redactSecrets(e)}`)
        respondJson(res, 500, { code: 'internal', error: 'internal error' })
      })
  })
}
