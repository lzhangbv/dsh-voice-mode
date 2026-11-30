/**
 * prefetch 清单 ↔ 运行时清单一致性守卫（E0 报告 2026-11-18 的根因就是两者漂移）。
 * 运行：node test/prefetch-pins.test.mjs（npm test 串联）
 *
 * 约束：
 *  1) scripts/prefetch.mjs 里出现的每个 sha256，必须也出现在 src/tts-local.ts（或 asr-host.ts）的运行时清单里，
 *     否则预下载的是「另一份文件」，运行时校验必然失败。
 *  2) Kokoro FP32 的 revision 必须与 src/tts-local.ts 的 kokoroSpec 完全一致——上游 main 会替换同名文件，
 *     不锁 revision 时新装用户永远下不动（实测：3 个文件已漂移）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { kokoroSpec, KOKORO_MODEL_DIR_FP32 } from '../src/tts-local.ts'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

const prefetch = read('../scripts/prefetch.mjs')
const asrHost = read('../src/asr-host.ts')

let passed = 0
const t = (name, fn) => {
  fn()
  passed += 1
  console.log(`  ✓ ${name}`)
}

console.log('prefetch-pins')

t('Kokoro FP32 预下载使用运行时固定的版本', () => {
  const revisions = Array.from(prefetch.matchAll(/rev: '([0-9a-f]{40})'/g), (m) => m[1])
  assert.deepEqual(revisions, [kokoroSpec().files[0].revision])
})

t('prefetch 的 Kokoro 下载 URL 与路径编码正确（不用 /main 且不把 "/" 编成 %2F）', () => {
  const kokoroBlock = prefetch.slice(prefetch.indexOf('Kokoro 中英朗读模型'))
  assert.ok(!kokoroBlock.includes(/\/tree\/main/.source), 'Kokoro 树枚举仍在请求 /tree/main')
  assert.ok(!kokoroBlock.includes(/\/resolve\/main\//.source), 'Kokoro 文件下载仍在请求 /resolve/main')
  assert.ok(kokoroBlock.includes('/tree/${rev}'), '树枚举未使用 revision')
  assert.ok(kokoroBlock.includes('/resolve/${rev}/'), '文件下载未使用 revision')
  assert.ok(!prefetch.includes('/resolve/main/'), 'downloadFile 仍硬编码 /resolve/main/（Kokoro 首轮必命中飘移 main）')
  assert.ok(prefetch.includes('MODEL_REVS[repo]'), 'downloadFile 必须按 MODEL_REVS 映射锁定 revision')
  assert.ok(!prefetch.includes('encodeURIComponent(rel)'), '不得对含 "/" 子路径整串 encodeURIComponent（会把 / 编成 %2F）')
  assert.ok(prefetch.includes("split('/').map(encodeURIComponent).join('/')"), '必须按路径分段编码')
})

t('预下载与运行时的 VAD 和 Kokoro 文件、SHA256 逐项一致', () => {
  const entries = []
  let repo = ''
  for (const line of prefetch.slice(0, prefetch.indexOf('const HOST_PRIMARY')).split('\n')) {
    const group = /^  '([^']+)': \{$/.exec(line)
    if (group) repo = group[1]
    const file = /^    '([^']+)': '([0-9a-f]{64})',$/.exec(line)
    if (file) entries.push([repo, file[1], file[2]])
  }
  const vad = /export const VAD_REPO = '([^']+)'/.exec(asrHost)[1]
  const vadFiles = asrHost.slice(asrHost.indexOf('const VAD_FILES:'), asrHost.indexOf('const VAD_FILES:') + 250)
  const vadShas = Array.from(vadFiles.matchAll(/file: '([^']+)',[^}]*sha256: '([0-9a-f]{64})'/g), (m) => [vad, m[1], m[2]])
  assert.equal(vadShas.length, 1)
  const expected = [...vadShas, ...kokoroSpec().files.map((f) => [KOKORO_MODEL_DIR_FP32, f.file, f.sha256])]
  assert.deepEqual(entries.sort(), expected.sort())
})

console.log(`\n${passed} passed`)
