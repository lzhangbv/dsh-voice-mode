/**
 * 自动发送等待与断句静音阈值独立。
 * 运行：node test/autosend-decouple.test.mjs（npm test 串联）。
 *
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { voiceClient } from './helpers/voice-client.mjs'
import { micRenderer, reactStub, asrStub } from './helpers/mic-renderer.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = join(here, '..')
const read = (f) => readFileSync(join(root, f), 'utf8')

let passed = 0
const t = (name, fn) => {
  fn()
  passed++
  console.log('  ✓ ' + name)
}

const clientSrc = read('src/client.tsx')
const asrSrc = read('src/asr.ts')

for (const [configuredDelay, expectedDelay] of [[undefined, 20], [1200, 1200], [0, 0]]) {
  const renderer = micRenderer()
  const client = await voiceClient({ react: reactStub, 'asr.ts': asrStub })
  const fetch = globalThis.fetch
  const boot = { ...client.bus.ui.boot, silenceMs: 2000, autoSendDelayMs: configuredDelay }
  globalThis.fetch = (url, init) => String(url).endsWith('/config')
    ? Promise.resolve({ ok: true, json: async () => boot })
    : fetch(url, init)
  let draft = ''
  const submissions = []
  try {
    await renderer.mount(() => client.MicButton({
      bus: client.bus,
      sessionId: 's1',
      useSession: select => select({ running: false }),
      useInput: select => select({ draft, phase: 'idle' }),
      inputActions: { setDraft(value) { draft = value }, submit() { submissions.push(draft); draft = '' } },
    }))
    renderer.button().props.onClick({ detail: 1 })
    await renderer.flush()
    assert.equal(client.bus.activeSessionId, 's1')
    const mic = globalThis.__micEngine
    mic.segmentFn('一条测试消息', {})
    if (expectedDelay > 0) await renderer.advance(expectedDelay - 1)
    assert.deepEqual(submissions, [])
    await renderer.advance(expectedDelay > 0 ? 1 : 0)
    assert.deepEqual(submissions, ['一条测试消息'])
    await renderer.render()
    await renderer.advance(500)
    t(`定稿后 ${expectedDelay}ms 自动发送一次（配置 ${configuredDelay ?? '缺省'}）`, () => {
      assert.deepEqual(submissions, ['一条测试消息'])
    })
  } finally {
    globalThis.fetch = fetch
    renderer.close()
    client.close()
    delete globalThis.__micEngine
  }
}

t('端点语义不变：asr.ts 端点判定仍比 config.silenceMs（精确形态锁，替代旧 n>=3 计数）', () => {
  // 旧实现 (asrSrc.match(/silenceMs/g) ?? []).length >= 3——实际 21 处，阈值无区分度
  // （删掉端点判定仍远大于 3）。改锁端点判定的精确形态：silenceMs > config.silenceMs。
  assert.ok(/silenceMs > config\.silenceMs/.test(asrSrc), 'asr.ts 端点判定（silenceMs > config.silenceMs）被删/改——端点语义被破坏')
})

t('端点权威在 host VAD：asr-host.ts 的 seg.vad 仍用 silenceMs()/1000（审查 Minor-3 补锁）', () => {
  const hostSrc = read('src/asr-host.ts')
  assert.ok(hostSrc.includes('silenceMs() / 1000'), 'host VAD 端点阈值被改成常量——端点语义被破坏')
  // 检测 VAD（打断）仍与断句解耦（0.5 固定 + detect 短阈值）
  assert.ok(/newVad\(vadPath, 0\.5, silenceMs\(\) \/ 1000\)/.test(hostSrc), 'seg.vad 构造形态被改')
})

t('门控保持：到点发射仍检查 speech/holding/playing/autoSend', () => {
  const idx = clientSrc.indexOf('const scheduleAutoSend =')
  const win = clientSrc.slice(idx, idx + 900)
  assert.ok(win.includes("eng.state === 'speech'"), '缺「用户仍在说」门')
  assert.ok(win.includes('eng.holding'), '缺 hold 门')
  assert.ok(win.includes('bus.ui.playing'), '缺播放门')
  assert.ok(win.includes("bootNow().autoSend === false"), '缺 autoSend 开关门')
})

console.log(`\nautosend-decouple：${passed} 项通过`)
