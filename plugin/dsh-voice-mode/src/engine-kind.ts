import { DEFAULT_EDGE_VOICE, DEFAULT_KOKORO_VOICE, DEFAULT_TTS_ENGINE } from './voice-defaults.ts'

export const LOCAL_ENGINE_KINDS = ['kokoro'] as const
export const CLOUD_ENGINE_KINDS = ['edge', 'openai'] as const
export const TTS_ENGINE_KINDS = [...LOCAL_ENGINE_KINDS, ...CLOUD_ENGINE_KINDS] as const

export type LocalTtsModel = (typeof LOCAL_ENGINE_KINDS)[number]
export type TtsEngineKind = (typeof TTS_ENGINE_KINDS)[number]
export const LEGACY_TTS_ENGINE_KINDS = ['vits', 'mimo', 'moss'] as const
export type LegacyTtsEngineKind = (typeof LEGACY_TTS_ENGINE_KINDS)[number]

export function isLegacyTtsEngine(value: unknown): value is LegacyTtsEngineKind {
  return LEGACY_TTS_ENGINE_KINDS.some((kind) => kind === value)
}

export function asTtsEngineKind(value: unknown): TtsEngineKind {
  return TTS_ENGINE_KINDS.find((kind) => kind === value) ?? 'kokoro'
}

export function isCloudEngine(value: unknown): value is (typeof CLOUD_ENGINE_KINDS)[number] {
  return CLOUD_ENGINE_KINDS.some((kind) => kind === value)
}

export function isLocalEngine(value: unknown): value is LocalTtsModel {
  return LOCAL_ENGINE_KINDS.some((kind) => kind === value)
}

export function isThirdPartyEngine(value: unknown): boolean {
  return value === 'openai'
}

export function usesBilingualSample(value: unknown): boolean {
  return isLocalEngine(value) || value === 'openai'
}

export function migrateTtsSettings<T extends Record<string, unknown>>(settings: T) {
  const { kokoroModel: _kokoroModel, ...current } = settings
  if (current.ttsEngine === 'moss') {
    return { ...current, ttsEngine: DEFAULT_TTS_ENGINE, voice: DEFAULT_EDGE_VOICE }
  }
  if (isLegacyTtsEngine(current.ttsEngine)) {
    return { ...current, ttsEngine: 'kokoro', voice: DEFAULT_KOKORO_VOICE }
  }
  return current
}
