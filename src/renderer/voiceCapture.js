/* global AudioWorkletProcessor, registerProcessor */
class FreeFallVoice extends AudioWorkletProcessor {
  frame = new Float32Array(512)
  offset = 0

  process(inputs) {
    const samples = inputs[0]?.[0]
    if (!samples) return true
    for (const sample of samples) {
      this.frame[this.offset++] = sample
      if (this.offset === this.frame.length) {
        this.port.postMessage(this.frame, [this.frame.buffer])
        this.frame = new Float32Array(512)
        this.offset = 0
      }
    }
    return true
  }
}

registerProcessor('freefall-voice', FreeFallVoice)
