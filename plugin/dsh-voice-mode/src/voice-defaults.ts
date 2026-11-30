export const DEFAULT_SILENCE_MS = 500
export const AUTO_SEND_DELAY = { defaultMs: 20, minMs: 0, maxMs: 5000 } as const
export const DEFAULT_TTS_ENGINE = 'edge'
export const DEFAULT_EDGE_VOICE = 'zh-CN-XiaoxiaoNeural'
export const DEFAULT_KOKORO_VOICE = 'zf_xiaobei'
export const ASR_MODELS = ['qwen3-asr', 'qwen3-asr-1.7b'] as const
export type AsrModel = (typeof ASR_MODELS)[number]
export const DEFAULT_ASR_MODEL: AsrModel = 'qwen3-asr-1.7b'
export const DEFAULT_RETRANSCRIBE = false

export const isAsrModel = (value: unknown): value is AsrModel => ASR_MODELS.some((model) => model === value)

export function migrateAsrSettings(settings: Record<string, unknown>): Record<string, unknown> {
  const { senseVoice, senseITN: _senseITN, ...current } = settings
  if (current.asrModel === 'zipformer') current.asrModel = DEFAULT_ASR_MODEL
  if (current.retranscribe === undefined && typeof senseVoice === 'boolean') {
    current.retranscribe = senseVoice
  }
  return current
}
