import { fileURLToPath } from 'node:url'

export const stubQwenAsr = {
  name: 'stub-qwen-asr',
  setup(build) {
    build.onResolve({ filter: /\.\.?\/qwen-asr\.ts$/ }, () => ({
      path: fileURLToPath(import.meta.url),
    }))
  },
}

export const QWEN_ASR_CHECKPOINTS = {
  'qwen3-asr': { repo: 'qwen-small' },
  'qwen3-asr-1.7b': { repo: 'qwen-large' },
}

export function createQwenAsr() {
  const hooks = globalThis.qwenTest
  return {
    state: () => 'ready',
    prepare: async () => true,
    createStream: () => hooks?.createStream?.() ?? {},
    decode: async (stream, chunks, final) => await hooks?.decode?.(stream, chunks, final) ?? '',
    freeStream: (stream) => hooks?.freeStream?.(stream),
    retranscribe: async (chunks) => await hooks?.retranscribe?.(chunks) ?? '',
    dispose() {},
  }
}
