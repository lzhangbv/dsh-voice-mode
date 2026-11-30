import assert from 'node:assert/strict'
import { build } from 'esbuild'

// Stub the inference engines while exercising the real upload, VAD and finalize paths.
const mocks = {
  'sherpa-onnx': `
    function createVad() {
      let heard = false
      return {
        acceptWaveform(pcm) { heard = pcm.some((n) => n > 0) },
        isDetected: () => heard,
        isEmpty: () => true,
        free() {},
      }
    }
    export default { createVad }
  `,
  './models.ts': `
    export const HOST_PRIMARY = 'https://huggingface.co'
    export const validateModelHost = () => HOST_PRIMARY
    export async function ensureModelFile() { return true }
  `,
  './qwen-asr.ts': `
    export const QWEN_ASR_CHECKPOINTS = {
      'qwen3-asr': { repo: 'qwen-small' },
      'qwen3-asr-1.7b': { repo: 'qwen-large' },
    }
    export function createQwenAsr(model) {
      let ready = false
      return {
        state: () => ready ? 'ready' : 'loading',
        prepare() {
          if (globalThis.asrCalls.qwenReady.has(model)) ready = true
          return Promise.resolve(ready)
        },
        dispose() { if (ready) globalThis.asrCalls.released.push(model) },
        createStream: () => ({ id: ++globalThis.asrCalls.streams, sentChunks: 0 }),
        async decode(stream, chunks, final) {
          globalThis.asrCalls.qwen.push({
            model, id: stream.id, final, samples: chunks.slice(stream.sentChunks).flatMap((chunk) => [...chunk]),
          })
          stream.sentChunks = chunks.length
          return final ? 'Qwen3-ASR' : 'live'
        },
        async retranscribe(chunks) {
          globalThis.asrCalls.second.push({ model, samples: chunks.flatMap((chunk) => [...chunk]) })
          if (globalThis.asrCalls.failSecond) throw new Error('second pass failed')
          return 'full utterance'
        },
        freeStream() {},
      }
    }
  `,
}
const result = await build({
  entryPoints: ['src/asr-host.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  plugins: [{
    name: 'asr-stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /.*/ }, ({ path }) => (
        Object.hasOwn(mocks, path) ? { path, namespace: 'asr-stub' } : undefined
      ))
      esbuild.onLoad({ filter: /.*/, namespace: 'asr-stub' }, ({ path }) => ({ contents: mocks[path] }))
    },
  }],
})
const { createAsrRuntime } = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'))
globalThis.asrCalls = { qwenReady: new Set(), qwen: [], released: [], second: [], streams: 0 }
let asrModel = 'qwen3-asr'
let retranscribe = false
const notices = []
const runtime = createAsrRuntime({
  cacheDir: '/unused-test-cache',
  modelHost: () => '',
  asrModel: () => asrModel,
  retranscribe: () => retranscribe,
  silenceMs: () => 500,
  allowCustomHost: false,
  bargeInMode: () => 'auto',
  broadcast: (type, data) => { if (type === 'asr-notice') notices.push(data) },
})

try {
  const pcm = new Float32Array([1, 2, 3])
  assert.equal((await runtime.feed('test', pcm.subarray(0, 2), false, 0, 1)).loading, true)
  assert.deepEqual(asrCalls.qwen, [])
  asrCalls.qwenReady.add('qwen3-asr')
  assert.deepEqual(await runtime.feed('test', pcm.subarray(0, 2), false, 0, 1), {
    text: 'live', endpoint: false, isSpeech: true, speechConfirmed: true,
  })
  assert.deepEqual(asrCalls.qwen, [{ model: 'qwen3-asr', id: 1, final: false, samples: [1, 2] }])
  const [final, retry] = await Promise.all([
    runtime.feed('test', pcm.subarray(2), true, 2, 1),
    runtime.feed('test', pcm, true, 0, 1),
  ])
  assert.deepEqual(final, { text: 'Qwen3-ASR', speechConfirmed: true })
  assert.deepEqual(retry, final)
  assert.deepEqual(asrCalls.qwen, [
    { model: 'qwen3-asr', id: 1, final: false, samples: [1, 2] },
    { model: 'qwen3-asr', id: 1, final: true, samples: [3] },
  ])
  assert.deepEqual(asrCalls.second, [])

  runtime.reset('test')
  asrModel = 'qwen3-asr-1.7b'
  retranscribe = true
  asrCalls.qwenReady.add(asrModel)
  await runtime.retryModel('qwen', asrModel)
  assert.deepEqual(runtime.modelStatus().qwenModels[asrModel], { repo: 'qwen-large', state: 'ready' })
  runtime.releaseUnusedQwen(asrModel)
  assert.deepEqual(asrCalls.released, ['qwen3-asr'])
  assert.equal((await runtime.feed('test', pcm, false, 0, 2)).text, 'live')
  assert.equal((await runtime.feed('test', new Float32Array(0), true, pcm.length, 2)).text, 'full utterance')
  assert.deepEqual(asrCalls.qwen.slice(2, 4), [
    { model: asrModel, id: 2, final: false, samples: [1, 2, 3] },
    { model: asrModel, id: 2, final: true, samples: [] },
  ])

  assert.equal((await runtime.feed('test', pcm, true, 0, 2)).text, 'full utterance')
  assert.deepEqual(asrCalls.second, [{ model: asrModel, samples: [1, 2, 3] }])

  runtime.reset('test')
  asrModel = 'qwen3-asr'
  runtime.releaseUnusedQwen(asrModel)
  assert.deepEqual(asrCalls.released, ['qwen3-asr', 'qwen3-asr-1.7b'])
  asrCalls.failSecond = true
  assert.equal((await runtime.feed('test', pcm, true, 0, 3)).text, 'Qwen3-ASR')
  assert.deepEqual(asrCalls.second[1], { model: asrModel, samples: [1, 2, 3] })
  assert.deepEqual(notices, [{ code: 'retranscribe_failed', sessionId: 'test' }])
  console.log('✓ Both Qwen checkpoints stream, switch, and use the same model for optional full-utterance decoding')
} finally {
  runtime.dispose()
}
