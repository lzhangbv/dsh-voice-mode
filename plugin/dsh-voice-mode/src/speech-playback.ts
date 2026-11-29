export const MAX_PLAYBACK_SENTENCES = 512

export interface PlaybackPosition {
  completed: number[]
  partial?: number
}

export interface QueuedSpeech {
  callId?: string
  sentences: { text: string; id?: number }[]
}

export function readPlaybackPosition(value: unknown): PlaybackPosition | undefined {
  if (!value || typeof value !== 'object') return
  const { completed, partial } = value as Partial<PlaybackPosition>
  const validId = (id: unknown): id is number =>
    typeof id === 'number' && Number.isSafeInteger(id) && id >= 0
  if (!Array.isArray(completed) || completed.length > MAX_PLAYBACK_SENTENCES || !completed.every(validId)) return
  return { completed, partial: validId(partial) ? partial : undefined }
}

/** The player reports IDs only. Resolve them against sentences emitted by this session's queue. */
export function describeInterruptedSpeech(calls: QueuedSpeech[], position: PlaybackPosition): string {
  const completed = new Set(position.completed)
  // Earlier calls have already cleared the player. Start with the last call it
  // reached and include any later calls still waiting in the queue.
  let lastReached = 0
  for (const [index, { sentences }] of calls.entries()) {
    if (sentences.some(({ id }) => id !== undefined && (completed.has(id) || position.partial === id))) {
      lastReached = index
    }
  }
  const records = calls.slice(lastReached).flatMap(({ callId, sentences }) => {
    const wasPlayed = ({ id }: QueuedSpeech['sentences'][number]): boolean => id !== undefined && completed.has(id)
    const firstUnconfirmed = sentences.findIndex((sentence) => !wasPlayed(sentence))
    if (firstUnconfirmed < 0) return []
    return [{
      tool_call_id: callId,
      heard_prefix: sentences.slice(0, firstUnconfirmed).map(({ text }) => text).join(' '),
      partial_sentence: sentences.some(({ id }) => id !== undefined && position.partial === id),
      later_completed_sentences: sentences.slice(firstUnconfirmed + 1).filter(wasPlayed).map(({ text }) => text),
    }]
  })
  if (records.length === 0) return ''
  const data = JSON.stringify(records).replaceAll('{{', '\\u007b\\u007b')
    .replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')
  return [
    'Voice playback interrupted. This record describes delivery of earlier speak calls.',
    'Only heard_prefix and later_completed_sentences are confirmed as played. A partial_sentence may have been heard in part.',
    'Use this record with the latest user instruction to decide what, if anything, to say next.',
    data,
  ].join('\n')
}
