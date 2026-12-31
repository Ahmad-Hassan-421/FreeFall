export const voiceSampleRate = 16000

export type Utterance = { speaking: boolean; audio?: ArrayBuffer }

export class UtteranceDetector {
  private recent: Float32Array[] = []
  private frames: Float32Array[] = []
  private consecutive = 0
  private voiced = 0
  private quiet = 0
  private floor = 0.003

  reset() {
    this.recent = []
    this.frames = []
    this.consecutive = 0
    this.voiced = 0
    this.quiet = 0
  }

  push(frame: Float32Array): Utterance {
    let power = 0
    for (const sample of frame) power += sample * sample
    const rms = Math.sqrt(power / frame.length)
    const voice = rms > Math.max(0.012, this.floor * 3)
    if (!this.frames.length) {
      this.recent = [...this.recent.slice(-6), frame]
      if (!voice) this.floor = this.floor * 0.9 + rms * 0.1
      this.consecutive = voice ? this.consecutive + 1 : 0
      if (this.consecutive < 3) return { speaking: false }
      this.frames = this.recent
      this.voiced = this.consecutive
      return { speaking: true }
    }
    this.frames.push(frame)
    this.voiced += Number(voice)
    this.quiet = voice ? 0 : this.quiet + 1
    if (this.quiet < 20 && this.frames.length < 624) return { speaking: true }
    const audio =
      this.voiced >= 6
        ? wave(this.frames.slice(0, this.quiet > 5 ? -this.quiet + 5 : undefined))
        : undefined
    this.reset()
    return { speaking: false, audio }
  }
}

function wave(frames: Float32Array[]) {
  const sampleCount = frames.reduce((sum, frame) => sum + frame.length, 0)
  const result = new ArrayBuffer(44 + sampleCount * 2)
  const bytes = new DataView(result)
  const ascii = (at: number, text: string) => {
    for (let index = 0; index < text.length; index++) bytes.setUint8(at + index, text.charCodeAt(index))
  }
  ascii(0, 'RIFF')
  bytes.setUint32(4, result.byteLength - 8, true)
  ascii(8, 'WAVEfmt ')
  bytes.setUint32(16, 16, true)
  bytes.setUint16(20, 1, true)
  bytes.setUint16(22, 1, true)
  bytes.setUint32(24, voiceSampleRate, true)
  bytes.setUint32(28, voiceSampleRate * 2, true)
  bytes.setUint16(32, 2, true)
  bytes.setUint16(34, 16, true)
  ascii(36, 'data')
  bytes.setUint32(40, sampleCount * 2, true)
  let offset = 44
  for (const frame of frames) {
    for (const sample of frame) {
      bytes.setInt16(offset, Math.round(Math.max(-1, Math.min(1, sample)) * 32767), true)
      offset += 2
    }
  }
  return result
}
