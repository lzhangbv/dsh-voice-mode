import type { Context } from '@deepseek-ai/cordis'
import type z from '@deepseek-ai/schemastery'

export declare const name = 'voice-mode'
export declare const inject: string[]

export type TtsEngineKind = 'edge' | 'kokoro' | 'openai'

export interface AsrReplacement {
  from: string[]
  to: string
}

export interface OpenAiTtsConfig {
  baseUrl: string
  apiKey: string
  apiKeys: Record<string, string>
  model: string
  voice: string
  instructions: string
  responseFormat: 'mp3' | 'wav'
  timeoutMs: number
  fallback: 'none' | 'kokoro' | 'moss' | 'vits'
  fallbackVoice: string
}

export declare const OpenAiTtsConfig: z<OpenAiTtsConfig>

export interface VoiceSettingsValue {
  ttsEngine: TtsEngineKind
  voice: string
  rate: number
  interruptLevel: 0 | 1 | 2
  silenceMs: number
  idleTimeoutMinutes: number
  modelHost: string
  autoSend: boolean
  autoSendDelayMs: number
  autoResume: boolean
  mode: 'toggle' | 'hold' | 'once'
  readAloud: 'voice' | 'always' | 'off'
  showCaptions: boolean
  showStatusBar: boolean
  bargeInMode: 'auto' | 'manual' | 'detect'
  echoGateDb: number
  shortcut: string
  composerShortcut: string
  spokenFormat: boolean
  asrModel: 'qwen3-asr' | 'qwen3-asr-1.7b'
  retranscribe: boolean
  wakeWord: string
  toolBeep: boolean
  captionFontSize: 0 | 1 | 2 | 3
  captionMaxWidth: 0 | 1 | 2
  backchannelYield: boolean
  bargeInSalvage: boolean
  asrReplacements: AsrReplacement[]
  llmCorrect: boolean
  openaiPreset: string
  openaiBaseUrl: string
  openaiModel: string
  openaiApiKey: string
  openaiApiKeys: Record<string, string>
  mimoApiKey: string
  yieldMs: number
}

export declare function createVoiceSettingsSchema(defs?: Partial<VoiceSettingsValue>): z<VoiceSettingsValue>
export declare const VoiceSettingsSchema: z<VoiceSettingsValue>

export interface Config {
  enabled: boolean
  cacheDir: string
  modelHost: string
  ttsEngine: TtsEngineKind | 'vits' | 'mimo' | 'moss'
  openaiTts: OpenAiTtsConfig
  allowLan: boolean
  asrReplacements: AsrReplacement[]
  allowCustomModelHost: boolean
  voice: string
  rate: number
  interruptLevel: 0 | 1 | 2
  silenceMs: number
  idleTimeoutMinutes: number
  autoSend: boolean
  autoSendDelayMs: number
  autoResume: boolean
  mode: 'toggle' | 'hold' | 'once'
  readAloud: 'voice' | 'always' | 'off'
  showCaptions: boolean
  showStatusBar: boolean
  bargeInMode: 'auto' | 'manual' | 'detect'
  echoGateDb: number
  shortcut: string
  composerShortcut: string
  spokenFormat: boolean
  asrModel: 'zipformer' | 'qwen3-asr' | 'qwen3-asr-1.7b'
  retranscribe?: boolean
  senseVoice?: boolean
  wakeWord: string
  toolBeep: boolean
  captionFontSize: 0 | 1 | 2 | 3
  captionMaxWidth: 0 | 1 | 2
  backchannelYield: boolean
  bargeInSalvage: boolean
  llmCorrect: boolean
  yieldMs: number
}

export declare const Config: z<Config>

export declare function apply(ctx: Context, config: Config): void
