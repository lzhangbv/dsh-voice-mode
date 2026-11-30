/**
 * Issue #15 host 侧修复回归（B1 之外的 Important/Minor）：混合定位——**合同级快速锁
 * **（源码形态/正则断言，毫秒级、不依赖时序）+ **行为级实证**（真编译 asr-host.ts /
 * tts-queue.ts 驱动，分钟级）。行为级用例共 3 条（文末两段 sweep + listEdgeVoices）：
 *  I2 错误响应一律 writeHead（gzip 包装器下隐式头会产出 ERR_CONTENT_DECODING_FAILED）；
 *  I4 限流键反代不塌缩（X-Forwarded-For 首段，仅回环来源采信；src/index.ts:619 读 for）；
 *  M7 /toggle 缺 on 显式 400；M6 /correct enabled=false 返 403 + per-client 限流键；
 *  M11 /asr、/stream 补跨源校验；M13 /models/clean 删两个 kokoro 精度目录；
 *  M3 /models/retry 补 .catch；M14 collectBody 413 后 pause + flush 后断流。
 *  R2 验真轮：M1 sweep 孤立 sid 扫描漏判 finalizing 在途定稿 → resetGen 代际可复用 →
 *    陈旧定稿文本写入新会话缓存（Important 回归）——loop2（resetGen 扫描）行为级实证。
 *  R3 验真轮：loop1（finalized 扫描）守卫行为级零锁 → 两段式用例补上（先产缓存再
 *    在途定稿+sweep；与 loop2 毒链用例互为独立变异锁定，只废其一另一个仍绿）。
 *    I-1 修复口径（R3 验真轮发现、落 4916bd8；R5 全库扫尾复核）：t 改 async 后**全部
 *    16 个 await 站点**——13 个既有同步用例转换 + 2 个异步用例（毒链/listEdgeVoices）
 *    落 c11d311（R2 验真轮发现；落地即为 await t( 调用，当时 t 仍同步故 await 空转——
 *    B1 反模式自此埋入）+ 1 个 R3 验真轮发现的 loop1 两段式（落 4916bd8）。commit
 *    message 的「15 个调用点」指**转换站点**（13+2，修复时点口径）、16 为**总站点**
 *    （含 R3 验真轮发现的 loop1 项）——两者并存各有定义。
 *    口径约定：轮次标签按**验真轮发现**归标签（与落地 commit 可能差一轮，如两个异步
 *    用例落 c11d311 但归 R2 标签），**以 git log 为最终事实**；同款约定已落 STATE
 *    （docs(I15-R6)，commit 62698e5）。
 * 运行：node test/host-fixes.test.mjs（离线，无网络/无 dsh 依赖）。
 */
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { stubQwenAsr } from './helpers/qwen-asr.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const src = (f) => readFileSync(join(here, '..', 'src', f), 'utf8')
const indexSrc = src('index.ts')

let passed = 0
const t = async (name, fn) => {
  await fn()
  passed++
  console.log('  ✓ ' + name)
}

console.log('I2 错误响应走 respondJson（writeHead 铁律）')
await t('denyNonLoopback / denyCrossOrigin 无隐式头路径', () => {
  // 隐式头 = statusCode 赋值 + setHeader + end 三段式；gzip 包装器只拦 writeHead。
  for (const guard of ['denyNonLoopback', 'denyCrossOrigin']) {
    const i = indexSrc.indexOf(`const ${guard} =`)
    assert.ok(i > 0, `缺 ${guard} 定义`)
    const body = indexSrc.slice(i, indexSrc.indexOf('\n  }\n', i))
    assert.ok(!/res\.statusCode\s*=/.test(body), `${guard} 仍走隐式头（gzip 下 ERR_CONTENT_DECODING_FAILED）`)
    assert.ok(!/res\.setHeader/.test(body), `${guard} 仍用 setHeader`)
    assert.ok(/respondJson\(res, 403/.test(body), `${guard} 未走 respondJson`)
  }
})
await t('全文件无隐式头三段式（新端点不会再成为第 N 个漏网的）', () => {
  // R15（Issue #15 Minor-H-15）：原先只对「已知端点清单」逐个断言，于是 /models/retry、
  // /settings 这类**不在清单里**的端点用同一形态写了隐式头三段式却没人管（gzip 包装器下
  // 产出「content-encoding: gzip 头 + 明文 body」）。清单式断言的固有缺口：新增端点时必须
  // 记得把它加进清单，否则漏网。改为**全文件形态断言**后，任何新端点写出隐式头都会立刻红。
  // 唯一豁免：SSE/二进制响应的 `res.writeHead(...)`（它走的是 gzip 包装器能识别的显式头路径）。
  const implicitStatus = [...indexSrc.matchAll(/res\.statusCode\s*=/g)]
  assert.equal(implicitStatus.length, 0, `仍有 ${implicitStatus.length} 处 res.statusCode 赋值（隐式头三段式）`)
  const implicitCT = [...indexSrc.matchAll(/res\.setHeader\(\s*'content-type'/g)]
  assert.equal(implicitCT.length, 0, `仍有 ${implicitCT.length} 处 res.setHeader('content-type', …)`)
  // Allow 之类的**非 content-type** 头允许单独 setHeader（writeHead 时与 respondJson 的头合并）。
  const allowOnly = [...indexSrc.matchAll(/res\.setHeader\('([^']+)'/g)].map((m) => m[1])
  assert.deepEqual([...new Set(allowOnly)], ['allow'], `res.setHeader 出现了 content-type 之外的用途：${allowOnly}`)
})
await t('preview / toggle / cancel 三处 429 与 /mode 400/500 全部 respondJson', () => {
  // 路由体内不得再出现隐式头三段式（405 Allow 头是合法的非 JSON 响应，排除）。
  const implicit = [...indexSrc.matchAll(/res\.statusCode\s*=\s*(\d+)[\s\S]{0,200}?res\.setHeader\('content-type'/g)]
  assert.equal(implicit.length, 0, `仍有 ${implicit.length} 处隐式头 JSON 响应（gzip 包装器下断链）`)
  for (const [path, status] of [
    ['preview', 429],
    ['toggle', 429],
    ['cancel', 429],
    ['mode', 400],
    // R15（H-15）：下面两个端点的 405 原先也是隐式头三段式，只是不在本清单里才漏网。
    ['models/retry', 405],
    ['settings', 405],
  ]) {
    const i = indexSrc.indexOf(`path: \`\${base}/${path}\``)
    assert.ok(i > 0, `缺 /${path} 路由`)
    const end = indexSrc.indexOf('ctx.effect(() =>', i + 10)
    const body = indexSrc.slice(i, end > i ? end : i + 2000)
    assert.ok(body.includes(`respondJson(res, ${status}`), `/${path} 缺 respondJson ${status}`)
    assert.ok(!/res\.statusCode\s*=/.test(body), `/${path} 仍有隐式头路径`)
  }
})

console.log('I4 限流键反代不塌缩')
await t('clientKey：仅回环来源采信 X-Forwarded-For 首段', () => {
  const i = indexSrc.indexOf('const clientKey =')
  assert.ok(i > 0, '缺 clientKey 助手')
  const body = indexSrc.slice(i, indexSrc.indexOf('\n  }\n', i))
  assert.ok(/isLoopbackRequest\(req\)/.test(body), '未先校验回环——远端可伪造 XFF 绕过限流')
  assert.ok(/x-forwarded-for/.test(body), '未读 X-Forwarded-For')
  assert.ok(/split\(','\)\[0\]/.test(body), '未取首段（最左=原始客户端）')
  assert.ok(/remoteAddress/.test(body), '缺 remoteAddress 回退')
})
await t('preview / correct 限流键都经 clientKey（不再裸 remoteAddress / 全局键）', () => {
  assert.ok(indexSrc.includes('preview:${clientKey(req)}'), 'preview 键未走 clientKey')
  assert.ok(indexSrc.includes('correct:${clientKey(req)}'), 'correct 键未走 clientKey')
  assert.ok(!/preview:\$\{req\.socket\.remoteAddress/.test(indexSrc), 'preview 仍裸用 remoteAddress')
  assert.ok(!/limiter\.hit\('correct'/.test(indexSrc), 'correct 仍是全局键（一人点满、全体回退原文）')
})

console.log('M6 /correct 语义分流')
await t('enabled=false 返 403 voice_disabled（不再与限流 429 混谈）', () => {
  const i = indexSrc.indexOf('path: `${base}/correct`')
  const end = indexSrc.indexOf('ctx.effect(() =>', i + 10)
  const body = indexSrc.slice(i, end)
  assert.ok(body.includes("respondJson(res, 403, { code: 'voice_disabled'"), 'enabled=false 未返 403 voice_disabled')
  assert.ok(body.includes('normalizePromptLang(parsed.lang)'), 'lang 未走 prompts.ts 单一真源')
  assert.ok(!/parsed\.lang === 'en'/.test(body), 'lang 仍内联 === 判断（en-US/zh-CN 会被误判）')
})

console.log('M7 /toggle 缺 on 显式 400')
await t('on 缺失显式 400，不静默落退出分支', () => {
  const i = indexSrc.indexOf('path: `${base}/toggle`')
  const end = indexSrc.indexOf('ctx.effect(() =>', i + 10)
  const body = indexSrc.slice(i, end)
  assert.ok(/if \(on === undefined\)/.test(body), '缺 on===undefined 分支')
  assert.ok(body.includes("respondJson(res, 400, { code: 'bad_request', error: 'on required' })"), 'on 缺失未显式 400')
  // 非布尔仍须 400（原守卫不能被上述分支吃掉）
  assert.ok(/if \(typeof on !== 'boolean'\)/.test(body), '缺 on 非布尔守卫')
})

console.log('M11 /asr 与 /stream 补跨源校验')
await t('两个路由都在 denyNonLoopback 之后紧跟 denyCrossOrigin', () => {
  for (const p of ['asr', 'stream']) {
    const i = indexSrc.indexOf(`path: \`\${base}/${p}\``)
    assert.ok(i > 0, `缺 /${p} 路由`)
    const body = indexSrc.slice(i, i + 400)
    const nb = body.indexOf('denyNonLoopback(req, res)')
    const co = body.indexOf('denyCrossOrigin(req, res)')
    assert.ok(nb > 0 && co > nb, `/${p} 未在回环校验后补跨源校验`)
  }
})

console.log('本地模型清理')
await t('仅删除 Kokoro FP32 的插件缓存', () => {
  const start = indexSrc.indexOf('path: `${base}/models/clean`')
  const body = indexSrc.slice(start, indexSrc.indexOf('ctx.effect(() =>', start + 10))
  assert.ok(body.includes("const engine = 'kokoro'"))
  assert.ok(body.includes('rm(join(config.cacheDir, KOKORO_MODEL_DIR_FP32)'))
  assert.ok(!body.includes('int8'))
})

console.log('M3 /models/retry 补 .catch')
await t('retryModel 链带 .catch（对齐 download/clean）', () => {
  const i = indexSrc.indexOf('path: `${base}/models/retry`')
  const end = indexSrc.indexOf('ctx.effect(() =>', i + 10)
  const body = indexSrc.slice(i, end)
  assert.ok(/void asr\s*\.retryModel\(kind,\s*qwenModel\)/.test(body), 'retryModel 应透传待准备的 Qwen 型号')
  assert.ok(/\.catch\(\(e\) =>/.test(body), 'retryModel 缺 .catch——异常逃逸成未处理 rejection，HTTP 永不响应')
})

console.log('M14 collectBody 413 后止读断流')
await t('413 分支 pause + flush 后 destroy', () => {
  const i = indexSrc.indexOf('function collectBody')
  const body = indexSrc.slice(i, indexSrc.indexOf('\n}\n', i))
  const over = body.indexOf("respondJson(res, 413")
  assert.ok(over > 0, '缺 413 分支')
  const tail = body.slice(over, over + 600)
  assert.ok(/req\.pause\(\)/.test(tail), '413 后未 pause——请求流继续读入累积内存')
  assert.ok(/res\.once\('finish', \(\) => req\.destroy\(\)\)/.test(tail), '413 后未断流（且不得在 flush 前 destroy，否则客户端收到截断响应）')
})

console.log('I3 + M7 zod 界（两层一致）')
await t('Config 数值字段与 settings schema 同界', () => {
  const cfg = indexSrc.slice(indexSrc.indexOf('export const Config:'), indexSrc.indexOf('/**\n * 0.1.7+ 路径 B'))
  const expect = [
    ['rate', 0.5, 2],
    ['silenceMs', 500, 30000],
    ['idleTimeoutMinutes', 1, 120],
    ['echoGateDb', 3, 12],
    ['yieldMs', 500, 3000],
  ]
  for (const [field, min, max] of expect) {
    // 形如 `rate: z.number().min(0.5).max(2).default(1.1)`——链上可能还有 .description(...)
    const m = new RegExp(`${field}: z\\.number\\(\\)((?:\\.(?:min|max)\\([^)]*\\))*)\\.default`).exec(cfg)
    assert.ok(m, `Config.${field} 不是 z.number().min().max().default 形态`)
    assert.ok(m[1].includes(`.min(${min})`), `Config.${field} 缺 .min(${min})`)
    assert.ok(m[1].includes(`.max(${max})`), `Config.${field} 缺 .max(${max})`)
  }
})

console.log('M15 turnGen 随回合表一并清理')
await t('clearTurnState 同时清 turnStates 与 turnGen，退出和被抢占都走它', () => {
  assert.ok(/const clearTurnState = /.test(indexSrc), '缺 clearTurnState 助手')
  const uses = indexSrc.match(/clearTurnState\((?:sid|previous|sessionId)\)/g) ?? []
  assert.equal(uses.length, 2, `clearTurnState 应覆盖共用退出路径和被抢占，实际 ${uses.length}`)
  // 三处旧写法（setTurn + turnStates.delete 成对）不得残留
  const leftovers = indexSrc.match(/turnStates\.delete\(/g) ?? []
  assert.equal(leftovers.length, 1, `turnStates.delete 应只在 clearTurnState 内出现一次，实际 ${leftovers.length}`)
})

console.log('R2：sweep 孤立 sid 扫描必须排除 finalizing 在途定稿（快速契约锁）')
await t('两个扫描循环的 continue 条件都含 finalizing.has(sid)', () => {
  const asrSrc = src('asr-host.ts')
  // M1 引入的回归：只判 segments.has(sid) 会在 二次识别 窗口内误删 resetGen → 代际可复用
  // → 陈旧定稿文本写入新会话缓存（Important）。行为级实证两条（文末，耗时长）：
  //   loop2（resetGen 扫描）= R2 毒链用例；loop1（finalized 扫描）= R3 两段式用例。
  // 本快速锁不依赖时序，但单独不足以定位到具体循环——变异实证：只废 loop1 守卫时
  // 本锁对 loop1 的失守不可见（两条循环同形），行为级用例才分得开。
  // 2026-11-20 A1 审计：sweep **只允许**清扫 finalized 缓存；resetGen 是会话代际计数器，
  // 一旦随 sweep 删除就会回落到 0、破坏单调性（旧 epoch 可能与新会话撞号）。
  // A1 审计：旧锁只要求行内含 finalizing.has(sid) 子串（改成恒真表达式仍绿）。
  // 改为整条 if 条件形状锁：segments 与 finalizing 必须同时参与判定，且紧接 continue。
  const guards = [...asrSrc.matchAll(/if \(\s*segments\.has\(sid\)[^\n]*finalizing\.has\(sid\)[^\n]*\)\s*continue/g)]
  assert.equal(guards.length, 1, `sweep 应只剩 1 处「segments || finalizing → continue」形状，实际 ${guards.length}`)
  for (const [full] of guards) {
    assert.ok(/segments\.has\(sid\)\s*\|\|\s*finalizing\.has\(sid\)/.test(full), `两个判据必须是「或」关系：${full.trim()}`)
  }
  assert.ok(!/for \(const sid of resetGen\.keys\(\)\)/.test(asrSrc), 'resetGen 不得有 sweep 扫描循环（代际必须单调）')
})

// ---------------------------------------------------------------------------
// R2 验真轮：M1 sweep 孤立 sid 扫描漏判 finalizing 在途定稿（Important 回归）
//
// 毒链（实测复现，非推理）：
//   进模式 reset(gen=1) → 首句 final 在途（二次识别 挂起，段已同步摘除）→
//   30s sweep 只判 segments.has(sid)=false → resetGen.delete(sid) →
//   barge-in reset() 令 gen 回到 1（计数器被复用）→ 旧定稿 .then 的代际守卫
//   1===1 通过 → 陈旧文本写入新会话 epoch 0 缓存 → 下一句 final 缓存命中返回旧文本
//   （autoSend 默认开，错文本可能直接发出）。
// 修法判定：sweep 两个扫描循环都必须同时排除 finalizing.has(sid)——finalize 入口
// 摘段与 finalizing 登记是同一同步块，故 二次识别 窗口内 segments 恒无该 sid 而
// finalizing 恒有，是精确的在途信号。
//
// 本用例为行为级实证：真编译 asr-host.ts，桩掉 sherpa-onnx / models / Qwen ASR
// （decode 可控挂起），按真实 30s sweep 间隔走完整毒链。耗时 ~32s（sweep 间隔
// 30s 无法压缩），是为 Important 回归付的必要成本。
// ---------------------------------------------------------------------------
console.log('R2：sweep 不得在定稿在途时回收 resetGen（代际复用毒链）')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const sweepTmp = join(tmpdir(), 'dsh-vm-sweep-fix')
mkdirSync(sweepTmp, { recursive: true })
writeFileSync(
  join(sweepTmp, 'sherpa-stub.mjs'),
  `
export function createVad() {
  return {
    acceptWaveform: () => {}, isDetected: () => false, isEmpty: () => true,
    front: () => ({ samples: new Float32Array(0), start: 0 }), pop: () => {},
    clear: () => {}, free: () => {},
  }
}
export default { createVad }
`,
)
// models 桩：ensureModelFile/ensureModelTree 恒 true（跳过 SHA256 与下载）
writeFileSync(
  join(sweepTmp, 'models-stub.mjs'),
  `
export const HOST_PRIMARY = 'https://huggingface.co'
export function validateModelHost(h, _a) { return h || HOST_PRIMARY }
export async function ensureModelFile() { return true }
export async function ensureModelTree() { return true }
`,
)
const sweepBundle = join(sweepTmp, 'asr-host.bundle.mjs')
await build({
  entryPoints: [join(here, '..', 'src', 'asr-host.ts')],
  outfile: sweepBundle,
  bundle: true,
  format: 'esm',
  platform: 'node',
  alias: { 'sherpa-onnx': join(sweepTmp, 'sherpa-stub.mjs') },
  plugins: [
    { name: 'stub-models', setup(b) { b.onResolve({ filter: /\.\.?\/models\.ts$/ }, () => ({ path: join(sweepTmp, 'models-stub.mjs') })) } },
    stubQwenAsr,
  ],
  logLevel: 'silent',
})
const { createAsrRuntime } = await import(pathToFileURL(sweepBundle).href)

const pendingPasses = new Map()
const hangingPasses = new Set([0])
let secondPasses = 0
globalThis.qwenTest = {
  retranscribe() {
    const call = secondPasses++
    if (hangingPasses.has(call)) return new Promise((resolve) => pendingPasses.set(call, resolve))
    return 'FRESH-TEXT'
  },
}
const releasePass = (call, text) => pendingPasses.get(call)(text)

await t('定稿在途时 sweep 不回收 resetGen：barge-in 后旧定稿不得写入新会话缓存', async () => {
  const SID = 's-sweep'
  const samples = new Float32Array(1600).fill(0.1)
  const rt = createAsrRuntime({
    cacheDir: sweepTmp,
    modelHost: () => 'huggingface.co',
    retranscribe: () => true,
    silenceMs: () => 1500,
    allowCustomHost: false,
    broadcast: () => {},
    bargeInMode: () => 'auto',
  })
  try {
    // T≈0：进模式 → reset 令 gen=1（毒链起点：必须先有代际，删除才会造成「复用」）
    rt.reset(SID)
    // 等到 sweep 间隔（30s）临近再发起定稿，使 sweep 必然落在 二次识别 窗口内。
    await sleep(29000)
    // T≈29s：首句 final —— 段被同步摘除（segments 无 sid），finalizing 登记，
    // 二次识别 挂在桩的 decode 上（≤20s 超时前由本测试放行）。
    const first = rt.feed(SID, samples, true, 0, 0, true)
    await sleep(400) // 等 finalizing 登记完成（feed 内有 await worker.prepare）
    // T≈30s：sweep 触发。有 bug 时 resetGen[sid] 被删；修复后 finalizing.has(sid) 拦下。
    await sleep(2200)
    // barge-in：reset() 再递增代际。有 bug 时计数器已删 → gen 回到 1（复用）；
    // 修复后 gen=2，旧定稿的守卫 2!==1 必然拦下写回。
    rt.reset(SID)
    // 放行在途定稿（陈旧文本）。修复后其 .then 因代际不匹配放弃写缓存。
    releasePass(0, 'STALE-TEXT')
    await first
    await sleep(100)
    // 下一句 final（新会话 epoch 0）：缓存命中=旧文本被投毒；未命中=重新定稿得新文本。
    const second = await rt.feed(SID, samples, true, 0, 0, true)
    assert.equal(
      second.text,
      'FRESH-TEXT',
      '毒链复现：sweep 在定稿在途时回收了 resetGen → 代际复用 → 陈旧文本写入新会话缓存（autoSend 默认开会直接发出错文本）',
    )
    assert.equal(secondPasses, 2, '第二次 final 应重新定稿（缓存未被陈旧文本污染）')
  } finally {
    rt.dispose()
  }
})

// ---------------------------------------------------------------------------
// R3 验真轮：sweep loop1（finalized 扫描循环）的 finalizing 守卫零有效锁——
// 现有毒链用例首句在途时 finalized 为空（reset 会清 finalized，见 runtime.reset），
// loop1 的 finalized.keys() 迭代结构上够不到；上方「快速契约锁」虽两条循环都扫，
// 但行为级只覆盖了 loop2（resetGen 扫描）。
//
// 两段式（关键：全程不插 reset——reset 会清 finalized，缓存存活本身即是判据）：
//   阶段 1：epoch0 定稿成功 → finalized[SID][0]='FIRST-OK'（loop1 的扫描对象）；
//   阶段 2：等到 30s sweep 临近 → epoch1 定稿在途（二次识别 挂起、段已摘除）→
//           sweep 落入窗口：loop1 见 finalized 非空 + finalizing 在途；
//           修复 → continue（缓存与代际都存活）；bug → 删 finalized+resetGen；
//   阶段 3：第三句 final（epoch0）→ 修复：命中阶段 1 缓存原样返回（不重新定稿）；
//           bug：缓存被删 → 重新定稿得 FRESH-TEXT（且 二次识别调用数 +1）。
// 耗时 ~31s（sweep 间隔 30s 无法压缩）。
// ---------------------------------------------------------------------------
console.log('R3：sweep loop1（finalized 扫描）不得在定稿在途时删缓存')

await t('sweep loop1 finalizing 守卫：定稿缓存存在时在途定稿不回收（缓存存活+不重定稿）', async () => {
  const SID = 's-sweep-loop1'
  const samples = new Float32Array(1600).fill(0.1)
  const base = secondPasses
  const rt = createAsrRuntime({
    cacheDir: sweepTmp,
    modelHost: () => 'huggingface.co',
    retranscribe: () => true,
    silenceMs: () => 1500,
    allowCustomHost: false,
    broadcast: () => {},
    bargeInMode: () => 'auto',
  })
  try {
    rt.reset(SID) // gen=1
    // ── 阶段 1：epoch0 定稿成功 → 产生 finalized 缓存
    const i1 = secondPasses
    hangingPasses.add(i1)
    const first = rt.feed(SID, samples, true, 0, 0, true)
    await sleep(300)
    releasePass(i1, 'FIRST-OK')
    await first
    await sleep(100)
    // ── 阶段 2：逼近 30s sweep 间隔 → epoch1 定稿在途（二次识别 挂起制造窗口）
    // 注意 feed 实参顺序是 (sessionId, samples, final, offset, epoch, manualPressed)：
    // 阶段 2 必须用**不同 epoch**（1），否则会命中阶段 1 的 epoch0 缓存而直接返回，
    // 根本不会产生在途定稿——那样 sweep 见 finalizing 无该 sid 而删缓存是**正确**行为，
    // 用例会假红（实测阶段 2 返回 'FIRST-OK'、secondPasses 不增即此因）。
    await sleep(29200)
    const i2 = secondPasses
    hangingPasses.add(i2)
    const second = rt.feed(SID, samples, true, 0, 1, true)
    await sleep(400) // 等 finalizing 登记完成（feed 内有 await worker.prepare）
    // T≈30s：sweep 触发。loop1 见 finalized.has(SID)（阶段 1 产出）+ finalizing.has(SID)
    //   → 修复 continue；bug（守卫废）删 finalized+resetGen。
    await sleep(2200)
    // 放行在途定稿（无 reset → 代际不变，写回守卫 1===1 两条路径都放行；
    // 差别只在缓存是否被 sweep 删过：bug 路径 finalized 被删后由写回重建为 {1:…}，
    // 阶段 1 的 epoch0 条目已丢失）。
    releasePass(i2, 'STALE-TEXT-1')
    await second
    await sleep(100)
    // ── 阶段 3：第三句 final（epoch0）：修复命中阶段 1 缓存；bug 缓存缺席重新定稿
    const third = await rt.feed(SID, samples, true, 0, 0, true)
    assert.equal(
      third.text,
      'FIRST-OK',
      'loop1 守卫失效：sweep 在定稿在途时删了 finalized 缓存——客户端重试同 epoch final 将丢缓存重定稿（loop1 行为级零锁）',
    )
    assert.equal(secondPasses, base + 2, '第三句应命中阶段 1 缓存（未重新定稿）')
  } finally {
    // 生命周期依赖同上方毒链用例（勿改回随手 rmSync）：dispose 清 sweep timer +
    // 确定性等 worker 终止；sweepTmp 固定目录不删除（worker 入口模块延迟加载）。
    rt.dispose()
  }
})

// ---------------------------------------------------------------------------
// R2 验真轮：listEdgeVoices 的超时 timer 成功后必须 clear（与 asr-host 二次识别 的
// M2 同一反模式）。早年只 unref——race 落定后 timer 仍走完，/voices 每次调用留一个
// 30s 悬挂 timer；设置面板反复拉取音色即累积。unref 至少保证不拖住进程退出，故
// 「只 unref 不 clear」这一中间态在外部不可观测（getActiveResourcesInfo 不报 unref'd
// timer），本用例锁的是「clear 到位」：清掉后进程无悬挂 Timeout。
// 实现策略同 asr-host 行为测试：esbuild 真编译 tts-queue.ts，桩掉 msedge-tts。
// ---------------------------------------------------------------------------
console.log('R2：listEdgeVoices 超时 timer 落定即 clear')

const ttsqTmp = join(tmpdir(), 'dsh-vm-ttsq-fix')
mkdirSync(ttsqTmp, { recursive: true })
writeFileSync(
  join(ttsqTmp, 'msedge-stub.mjs'),
  `
export const OUTPUT_FORMAT = { AUDIO_24KHZ_48KBITRATE_MONO_MP3: 'audio-24khz-48kbitrate-mono-mp3' }
export class MsEdgeTTS {
  async setMetadata() {}
  async getVoices() {
    return [{ ShortName: 'zh-CN-XiaoxiaoNeural', Locale: 'zh-CN', Gender: 'Female', FriendlyName: 'X' }]
  }
  toStream() { return { audioStream: (async function* () {})() } }
  async close() {}
}
`,
)
const ttsqBundle = join(ttsqTmp, 'tts-queue.bundle.mjs')
await build({
  entryPoints: [join(here, '..', 'src', 'tts-queue.ts')],
  outfile: ttsqBundle,
  bundle: true,
  format: 'esm',
  platform: 'node',
  alias: { 'msedge-tts': join(ttsqTmp, 'msedge-stub.mjs') },
  logLevel: 'silent',
})
const { listEdgeVoices } = await import(pathToFileURL(ttsqBundle).href)

await t('listEdgeVoices 返回后无新增悬挂 Timeout（30s 超时 timer 已 clear）', async () => {
  // 用增量而非绝对值：本文件前段的 sweep 行为测试可能留下其它 timer 句柄，
  // 绝对值断言会误红。关键是「调用前后不增加」。
  const before = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length
  const voices = await listEdgeVoices()
  assert.equal(voices.length, 1, '桩应返回 1 个音色')
  await sleep(60) // 让 microtask/IO 排空后再采样
  const after = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length
  assert.equal(after, before, `新增 ${after - before} 个悬挂 Timeout——超时 timer 未 clear（/voices 反复调用会累积）`)
})

// ---------------------------------------------------------------------------
await t("Minor-3：warmupAsr 返回后无新增悬挂 ref'd Timeout（5s race timer 已 clear）", async () => {
  const rt = createAsrRuntime({
    cacheDir: sweepTmp,
    modelHost: () => 'huggingface.co',
    retranscribe: () => true,
    silenceMs: () => 1500,
    allowCustomHost: false,
    broadcast: () => {},
    bargeInMode: () => 'auto',
  })
  try {
    // 增量断言：runtime 自带 sweep interval（1 个 ref'd Timeout），只看「不增加」。
    const before = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length
    await rt.warmupAsr('qwen3-asr')
    await sleep(80) // 让 microtask/IO 排空后再采样
    const after = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length
    assert.equal(
      after,
      before,
      `新增 ${after - before} 个悬挂 ref'd Timeout——5s race timer 未 clear（每次 /toggle on 留一个，关停窗口内拖住 host 退出）`,
    )
  } finally {
    rt.dispose()
  }
})

console.log(`\nhost-fixes：${passed} 项通过`)
