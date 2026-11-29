import assert from 'node:assert/strict'
import { tick, voiceHost } from './helpers/voice-host.mjs'
import { voiceClient } from './helpers/voice-client.mjs'
import { asrStub, micRenderer, reactStub } from './helpers/mic-renderer.mjs'

const host = await voiceHost({ readAloud: 'tool' })
const sessionId = 'voice-session'
const turn = new AbortController()
const { signal } = turn
const agent = { id: sessionId }
const { tool, options } = host.tools.get('speak')
const { tool: endVoice, options: endOptions } = host.tools.get('end_voice_session')
const prompts = []
const session = {
  async prompt(text, mode) { prompts.push({ sessionId, text, mode }) },
  cancel() { turn.abort() },
}
const renderer = micRenderer()
const client = await voiceClient({ react: reactStub, 'asr.ts': asrStub }, {
  sessions: { binding: (id) => id === sessionId ? { session } : undefined },
})
let audioContext
let outputTime = 0
window.AudioContext = class {
  currentTime = 0
  constructor() { audioContext = this }
  resume() {}
  createGain() {
    return { connect() {}, gain: { value: 1, cancelScheduledValues() {}, setTargetAtTime() {} } }
  }
  createBufferSource() { return { connect() {}, start() {}, stop() {} } }
  async decodeAudioData() {
    return { duration: 1, sampleRate: 16000, getChannelData: () => new Float32Array(16) }
  }
  getOutputTimestamp() { return { contextTime: outputTime, performanceTime: 1 } }
}
globalThis.location.protocol = 'dsh-app:'
let draft = ''
const props = {
  bus: client.bus,
  sessionId,
  useSession: select => select({ running: true }),
  useInput: select => select({ draft, phase: 'idle' }),
  inputActions: {
    setDraft(value) { draft = value },
    submit() { assert.fail('the busy voice session should submit via steer') },
  },
}
const config = { ...client.bus.ui.boot, readAloud: 'tool', autoSend: true, llmCorrect: false, bargeInMode: 'auto',
  backchannelYield: false, interruptLevel: 2 }
const browserFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith('/config')) return { ok: true, json: async () => config }
  if (!String(url).endsWith('/cancel')) return browserFetch(url, init)
  const response = await host.post('cancel', JSON.parse(init.body))
  for (const event of host.events().filter(event => event.type === 'audio-cutoff')) {
    client.emit('audio-cutoff', event)
  }
  return { ok: true, json: async () => JSON.parse(response.body) }
}

try {
  assert.equal(options.when({ agent }), false)
  assert.equal(endOptions.when({ agent }), false)
  await host.post('toggle', { sessionId, on: true, tabId: 'tab' })
  await renderer.mount(() => client.MicButton(props))
  renderer.button().props.onClick({ detail: 1 })
  await renderer.flush()
  assert.equal(client.bus.activeSessionId, sessionId)
  assert.equal(options.when({ agent }), true)
  assert.equal(options.when({ agent: { id: 'other-session' } }), false)
  assert.equal(endOptions.when({ agent }), true)
  assert.equal(endOptions.when({ agent: { id: 'other-session' } }), false)
  const assembly = { sections: [] }
  host.hooks.get('system-prompt/assemble')(assembly, { agent }, () => {})
  assert.match(assembly.sections[0].text, /「结束」.*end_voice_session/)

  host.pre(sessionId, 1)
  await host.speak(sessionId, '普通正文应当只显示文字。')
  assert.equal(host.jobs.length, 0, 'ordinary model text must not enter TTS')

  const heard = '请先到一楼大厅旁边的蓝色服务台等候。'
  const partlyPlayed = '接下来我会告诉你取件用的四位数字密码。'
  const interruptedCall = { agent, signal, callId: 'call-interrupted' }
  assert.equal(await tool.execute({ text: heard + partlyPlayed }, interruptedCall), 'Speech queued for playback.')
  await tick()
  assert.deepEqual(host.jobs.map(job => job.text), [heard])
  host.jobs[0].resolve()
  await tick()
  assert.equal(host.jobs[1].text, partlyPlayed)
  host.jobs[1].resolve()
  await tick()
  const oldFrames = host.events().filter(event => event.type === 'audio')
  for (const frame of oldFrames) client.emit('audio', frame)
  await tick()
  assert.equal(client.bus.ui.playing, true)
  const queuedCall = { agent, signal, callId: 'call-queued' }
  assert.equal(await tool.execute({ text: '还在合成的取件密码是八二四一。' }, queuedCall), 'Speech queued for playback.')
  await tick()
  assert.equal(host.jobs[2].text, '还在合成的取件密码是八二四一。')

  const mic = globalThis.__micEngine
  client.visibility(true)
  await renderer.flush()
  assert.equal(mic.active, true, 'the desktop must keep capturing while its window is covered')
  audioContext.currentTime = 2.2
  outputTime = 1.4
  globalThis.__micEngine.speakFrame(true)
  await renderer.flush()
  assert.equal(client.bus.ui.playing, false)
  assert.equal(signal.aborted, false)
  const cutoff = host.events().find(event => event.type === 'audio-cutoff')
  assert.equal(cutoff.through, oldFrames.at(-1).sentenceId)
  const playbackContext = host.contexts.get('voice-mode:playback-interruption')
  const report = playbackContext.text({ agent })
  assert.deepEqual(JSON.parse(report.split('\n').at(-1)), [
    { tool_call_id: 'call-interrupted', heard_prefix: heard, partial_sentence: true, later_completed_sentences: [] },
    { tool_call_id: 'call-queued', heard_prefix: '', partial_sentence: false, later_completed_sentences: [] },
  ])
  assert.equal(playbackContext.text({ agent: { id: 'other-session' } }), '', 'playback history is scoped to the same agent')
  assert.match(await tool.execute({ text: '旧步骤迟到的语音。' }, { agent, signal }), /interrupted/)
  host.jobs[2].resolve()
  await tick()
  assert.deepEqual(host.events().filter(event => event.type === 'audio'), oldFrames)
  for (const frame of oldFrames) client.emit('audio', frame)
  assert.equal(client.bus.ui.playing, false, 'late frames from old speech cannot restart it')
  host.pre(sessionId, 1, 2)
  assert.match(await tool.execute({ text: '旧任务的后续步骤。' }, { agent, signal }), /interrupted/)

  const followup = '测试继续跑，再检查一个空输入用例。'
  await session.prompt([{ type: 'text', text: followup }], 'steer')
  mic.segmentFn(followup, { force: false })
  await renderer.render()
  await renderer.advance(4000)
  assert.equal(prompts.length, 2)
  assert.deepEqual(prompts[1], prompts[0], 'ASR and typing use the same session and steer command')

  host.pre(sessionId, 1, 3, [{ source: { kind: 'user' } }])
  assert.equal(playbackContext.text({ agent }), report, 'the next steered step sees the confirmed playback position')
  assert.equal(await tool.execute({ text: '这是新的回复。' }, { agent, signal }), 'Speech queued for playback.')
  await tick()
  assert.equal(host.jobs.at(-1).text, '这是新的回复。')
  host.jobs.at(-1).resolve()
  await tick()
  const frames = host.events().filter(event => event.type === 'audio').slice(oldFrames.length)
  assert.ok(frames.some(frame => frame.final && frame.text === '这是新的回复。'))
  assert.ok(frames.every(frame => frame.sentenceId > cutoff.through))
  for (const frame of frames) client.emit('audio', frame)
  await tick()
  assert.equal(client.bus.ui.playing, true, 'speech can resume in the same agent turn')
  client.visibility(false)
  await renderer.flush()
  assert.equal(mic.starts, 1, 'visibility changes must not restart the desktop capture')

  renderer.control('mic-mute').props.onClick()
  await renderer.flush()
  assert.equal(mic.active, false)
  assert.equal(client.bus.ui.micMuted, true)
  assert.equal(client.bus.activeSessionId, sessionId, 'mute keeps the voice session open')
  assert.equal(client.bus.ui.playing, true, 'mute does not interrupt playback')
  client.key('input', { target: { isContentEditable: true } })
  mic.segmentFn('静音后迟到的转写。', { force: true })
  client.visibility(true)
  client.visibility(false)
  await renderer.advance(4000)
  assert.equal(mic.active, false, 'typing and window changes must not resume capture')
  assert.equal(client.bus.activeSessionId, sessionId, 'typing while muted must keep voice mode')
  assert.equal(prompts.length, 2, 'no microphone input may be sent while muted')
  renderer.control('mic-mute').props.onClick()
  await renderer.flush()
  assert.equal(client.bus.ui.micMuted, false)
  assert.equal(mic.active, true)
  assert.equal(mic.starts, 2)
  assert.equal(client.bus.ui.playing, true, 'unmute must keep current playback')

  client.visibility(true)
  await tool.execute({ text: '这句尚在合成。' }, { agent, signal })
  await tick()
  const pendingSpeech = host.jobs.at(-1)
  const spokenBeforeExit = host.events().filter(event => event.type === 'audio')
  assert.match(await endVoice.execute({}, { agent: { id: 'other-session' }, signal }), /inactive/)
  assert.match(await endVoice.execute({}, { agent, signal }), /Voice mode ended/)
  const modeEvent = host.events().filter(event => event.type === 'mode').at(-1)
  assert.deepEqual(modeEvent, { type: 'mode', active: null, ownerTabId: null })
  client.emit('mode', modeEvent)
  await renderer.flush()
  assert.equal(mic.active, false, 'leaving the mode must release desktop microphone capture')
  assert.equal(client.bus.ui.playing, false)
  assert.equal(signal.aborted, false, 'ending voice must not cancel agent work')
  assert.equal(endOptions.when({ agent }), false)
  pendingSpeech.resolve()
  await tick()
  assert.deepEqual(host.events().filter(event => event.type === 'audio'), spokenBeforeExit)
  const retry = await host.post('toggle', { sessionId, on: true, tabId: 'tab', recover: true })
  assert.deepEqual(JSON.parse(retry.body), { active: null, stale: true })
  const reopened = await host.post('toggle', { sessionId, on: true, tabId: 'tab' })
  assert.equal(JSON.parse(reopened.body).active, sessionId, 'the user can reopen voice mode explicitly')
  console.log('  ✓ desktop background interruption preserves the turn and submits the next voice message')
  console.log('  ✓ the model can release the microphone and audio while agent work continues')
} finally {
  renderer.close()
  client.close()
  await host.close()
  delete globalThis.__micEngine
}

const alwaysHost = await voiceHost()
try {
  const end = alwaysHost.tools.get('end_voice_session').tool
  await alwaysHost.post('focus', { sessionId, tabId: 'tab' })
  await alwaysHost.post('toggle', { sessionId, on: true, tabId: 'tab' })
  alwaysHost.pre(sessionId, 1)
  await end.execute({}, { agent, signal })
  alwaysHost.pre(sessionId, 1, 2)
  await alwaysHost.speak(sessionId, '本轮的退出确认只显示文字。')
  assert.equal(alwaysHost.jobs.length, 0, 'always mode must not read the hang-up confirmation')
  alwaysHost.pre(sessionId, 2)
  await alwaysHost.speak(sessionId, '下一条文字请求沿用自动朗读设置。')
  assert.equal(alwaysHost.jobs.length, 1, 'later text requests retain the always-read setting')
} finally {
  await alwaysHost.close()
}

for (const readAloud of ['voice', 'always']) {
  const legacy = await voiceHost({ readAloud })
  try {
    await legacy.post('toggle', { sessionId, on: true, tabId: 'tab' })
    assert.equal(legacy.tools.get('speak').options.when({ agent }), false)
    legacy.pre(sessionId, 1)
    await legacy.speak(sessionId, '正在朗读。')
    assert.equal(legacy.jobs.length, 1)
    await legacy.post('cancel', { sessionId, reason: 'interrupt' })
    legacy.jobs[0].resolve()
    await tick()

    legacy.pre(sessionId, 1, 2)
    await legacy.speak(sessionId, '后台任务的旧回复。')
    assert.equal(legacy.jobs.length, 1, 'old work stays quiet after barge-in')

    legacy.pre(sessionId, 1, 3, [{ source: { kind: 'user' } }])
    await legacy.speak(sessionId, '根据插话给出的新回复。')
    assert.equal(legacy.jobs.at(-1).text, '根据插话给出的新回复。', 'steering in the same turn resumes automatic reading')
    await legacy.post('cancel', { sessionId, reason: 'stop-reading' })
    legacy.jobs.at(-1).resolve()
    await tick()

    legacy.pre(sessionId, 1, 4, [{ source: { kind: 'user' } }])
    await legacy.speak(sessionId, '这个回合已手动停止朗读。')
    assert.equal(legacy.jobs.length, 2)

    legacy.pre(sessionId, 2)
    await legacy.speak(sessionId, '下一个回合恢复朗读。')
    assert.equal(legacy.jobs.at(-1).text, '下一个回合恢复朗读。')
    legacy.jobs.at(-1).resolve()
    await tick()
    console.log(`  ✓ ${readAloud} automatic reading resumes after steering and respects stop-reading`)
  } finally {
    await legacy.close()
  }
}

const oldHost = await voiceHost({ readAloud: 'tool', conditionalTools: false })
try {
  assert.equal(oldHost.tools.size, 0, 'do not publish unconditional voice tools on older hosts')
  assert.equal(oldHost.events().find(event => event.type === 'display')?.readAloud, 'voice')
  await oldHost.post('focus', { sessionId, tabId: 'tab' })
  await oldHost.speak(sessionId, '普通文字会话。')
  assert.equal(oldHost.jobs.length, 0)

  await oldHost.post('toggle', { sessionId, on: true, tabId: 'tab' })
  oldHost.pre(sessionId, 1)
  await oldHost.speak(sessionId, '旧版宿主正常自动朗读。')
  assert.equal(oldHost.jobs[0].text, '旧版宿主正常自动朗读。')
  oldHost.jobs[0].resolve()
  await tick()
  console.log('  ✓ older hosts fall back to voice-only automatic reading without global voice tools')
} finally {
  await oldHost.close()
}
