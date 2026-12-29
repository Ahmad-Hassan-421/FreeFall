import { useCallback, useEffect, useRef, useState } from 'react'
import type { API } from '../shared/contracts'

type Take = {
  stopped: boolean
  audio?: AudioContext
  stream?: MediaStream
  node?: ScriptProcessorNode
  samples: Float32Array[]
}

export function useVoice(api: API, active: boolean, onError: (message: string) => void) {
  const current = useRef<Take | null>(null)
  const [level, setLevel] = useState(0)
  const [recording, setRecording] = useState(false)

  const release = useCallback(
    async (send: boolean) => {
      const take = current.current
      if (!take) return
      take.stopped = true
      current.current = null
      take.node?.disconnect()
      take.stream?.getTracks().forEach((track) => track.stop())
      const rate = take.audio?.sampleRate ?? 16000
      if (take.audio) void take.audio.close()
      setRecording(false)
      setLevel(0)
      if (!send || !take.samples.length) {
        await api.request({ type: 'voice-cancel' })
        return
      }
      const count = take.samples.reduce((length, samples) => length + samples.length, 0)
      const samples = new Float32Array(count)
      let offset = 0
      for (const chunk of take.samples) {
        samples.set(chunk, offset)
        offset += chunk.length
      }
      const ratio = rate / 16000
      const pcm = new Int16Array(Math.min(720000, Math.floor(count / ratio)))
      for (let index = 0; index < pcm.length; index++) {
        const start = Math.floor(index * ratio)
        const end = Math.min(count, Math.max(start + 1, Math.floor((index + 1) * ratio)))
        let sum = 0
        for (let i = start; i < end; i++) sum += samples[i]
        pcm[index] = Math.max(-32768, Math.min(32767, (sum / (end - start)) * 32767))
      }
      const response = await api.request({ type: 'voice-finish', audio: pcm.buffer })
      if (!response.ok) onError(response.error)
    },
    [api, onError],
  )

  const begin = useCallback(async () => {
    if (current.current) return
    const take: Take = { stopped: false, samples: [] }
    current.current = take
    const accepted = await api.request({ type: 'voice-start' })
    if (!accepted.ok) {
      if (current.current === take) current.current = null
      onError(accepted.error)
      return
    }
    if (take.stopped) {
      await api.request({ type: 'voice-cancel' })
      return
    }
    try {
      take.stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true },
        video: false,
      })
      if (take.stopped) {
        take.stream.getTracks().forEach((track) => track.stop())
        return
      }
      take.audio = new AudioContext()
      const source = take.audio.createMediaStreamSource(take.stream)
      const mute = take.audio.createGain()
      mute.gain.value = 0
      const node = take.audio.createScriptProcessor(4096, 1, 1)
      take.node = node
      node.onaudioprocess = (event) => {
        if (take.stopped) return
        const data = new Float32Array(event.inputBuffer.getChannelData(0))
        take.samples.push(data)
        setLevel(
          Math.min(1, Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length) * 9),
        )
        if (take.samples.length * data.length >= take.audio!.sampleRate * 44) void release(true)
      }
      source.connect(node)
      node.connect(mute).connect(take.audio.destination)
      await take.audio.resume()
      setRecording(true)
    } catch {
      onError('FreeFall could not access the microphone.')
      await release(false)
    }
  }, [api, onError, release])

  useEffect(() => {
    if (!active && recording) void release(false)
  }, [active, recording, release])
  useEffect(
    () => () => {
      void release(false)
    },
    [release],
  )
  return { begin, release, level, recording }
}
