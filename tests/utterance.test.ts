import { expect, it } from 'vitest'
import { UtteranceDetector } from '../src/renderer/utterance'

it('ignores ambient silence and emits separate WAV commands after spoken turns', () => {
  const detector = new UtteranceDetector()
  const silence = new Float32Array(512).fill(0.004)
  const speech = new Float32Array(512).fill(0.1)
  for (let i = 0; i < 65; i++) expect(detector.push(silence).audio).toBeUndefined()
  for (let turn = 0; turn < 2; turn++) {
    for (let i = 0; i < 12; i++) expect(detector.push(speech).audio).toBeUndefined()
    for (let i = 0; i < 19; i++) expect(detector.push(silence).audio).toBeUndefined()
    const utterance = detector.push(silence)
    expect(utterance.speaking).toBe(false)
    expect(Buffer.from(utterance.audio!).toString('ascii', 0, 4)).toBe('RIFF')
    expect(new DataView(utterance.audio!).getUint32(24, true)).toBe(16000)
  }
})
