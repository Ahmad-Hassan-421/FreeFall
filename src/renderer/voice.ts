import { useEffect, useRef, useState } from 'react'
import type { Snapshot } from '../shared/contracts'
import { api } from './common'
import { UtteranceDetector, voiceSampleRate } from './utterance'
import workletUrl from './voiceCapture.js?url&no-inline'

function microphoneError(error: unknown) {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone access is blocked. Check Settings → Voice.'
    case 'NotFoundError':
      return 'FreeFall could not find an active microphone.'
    case 'NotReadableError':
      return 'The microphone is busy or disconnected. Check the device and try again.'
    default:
      return 'FreeFall could not start listening. Check your microphone and try again.'
  }
}

type Capture = { context: AudioContext; stream?: MediaStream; node?: AudioWorkletNode }

export function useVoiceInput(
  phase: Snapshot['voicePhase'],
  paused: boolean,
  transcript: (text: string, sent: boolean) => void,
) {
  const capture = useRef<Capture | undefined>(undefined)
  const pause = useRef(paused)
  const onTranscript = useRef(transcript)
  const [notice, setNotice] = useState('')
  const [opening, setOpening] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  pause.current = paused
  onTranscript.current = transcript

  function release() {
    const current = capture.current
    capture.current = undefined
    if (!current) return
    if (current.node) {
      current.node.port.onmessage = null
      current.node.port.close()
      current.node.disconnect()
    }
    current.stream?.getTracks().forEach((track) => track.stop())
    if (current.context.state !== 'closed') void current.context.close().catch(() => undefined)
  }

  useEffect(() => {
    if (phase === 'idle' && !opening) {
      release()
      setSpeaking(false)
    }
  }, [phase, opening])
  useEffect(() => release, [])

  async function start() {
    if (capture.current || phase !== 'idle') return
    setOpening(true)
    setNotice('')
    const current = { context: new AudioContext({ sampleRate: voiceSampleRate }) } as Capture
    capture.current = current
    let failure: unknown
    try {
      const result = await api.request({ type: 'start-voice' })
      if (!result.ok) {
        setNotice(result.error)
        release()
        return
      }
      if (capture.current !== current) return
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      })
      if (capture.current !== current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      current.stream = stream
      const context = current.context
      await context.audioWorklet.addModule(workletUrl)
      if (capture.current !== current) return
      const detector = new UtteranceDetector()
      const node = new AudioWorkletNode(context, 'freefall-voice')
      current.node = node
      let sending = false
      let queued: ArrayBuffer | undefined
      let wasSpeaking = false
      const send = async (audio: ArrayBuffer) => {
        if (sending) {
          queued = audio
          return
        }
        sending = true
        try {
          const result = await api.request({ type: 'finish-voice', audio })
          if (capture.current !== current) return
          if (result.ok && result.text) onTranscript.current(result.text, Boolean(result.submitted))
          setNotice(result.ok ? (result.notice ?? '') : result.error)
        } catch {
          if (capture.current === current)
            setNotice('Could not transcribe that command. Try speaking again.')
        } finally {
          sending = false
          const next = queued
          queued = undefined
          if (next && capture.current === current && !pause.current) void send(next)
        }
      }
      node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
        if (capture.current !== current) return
        if (pause.current) {
          detector.reset()
          queued = undefined
          if (wasSpeaking) setSpeaking(false)
          wasSpeaking = false
          return
        }
        const next = detector.push(data)
        if (next.speaking !== wasSpeaking) {
          wasSpeaking = next.speaking
          setSpeaking(wasSpeaking)
          if (wasSpeaking) setNotice('')
        }
        if (next.audio) void send(next.audio)
      }
      for (const track of stream.getAudioTracks()) {
        track.onended = () => {
          if (capture.current !== current) return
          setNotice('The microphone disconnected. Reconnect it to start another session.')
          release()
          void api.request({ type: 'cancel-voice' })
        }
      }
      context.createMediaStreamSource(stream).connect(node).connect(context.destination)
      await context.resume()
    } catch (error) {
      failure = error
    } finally {
      if (failure !== undefined && capture.current === current) {
        release()
        setNotice(microphoneError(failure))
        void api.request({ type: 'cancel-voice' })
      }
      setOpening(false)
    }
  }

  function cancel() {
    release()
    setSpeaking(false)
    setNotice('')
    void api.request({ type: 'cancel-voice' })
  }

  return { start, cancel, notice, opening, speaking }
}

export function useSpeechAudio() {
  const player = useRef<HTMLAudioElement | undefined>(undefined)
  useEffect(() => {
    const pause = () => {
      if (document.hidden) player.current?.pause()
    }
    document.addEventListener('visibilitychange', pause)
    return () => {
      document.removeEventListener('visibilitychange', pause)
      player.current?.pause()
    }
  }, [])
  return player
}
