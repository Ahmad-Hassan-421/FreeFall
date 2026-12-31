import { useEffect, useRef, useState } from 'react'
import type { Snapshot } from '../shared/contracts'
import { api } from './common'

function microphoneError(error: unknown) {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone access is blocked. Open Settings → Voice to check your system permissions.'
    case 'NotFoundError':
      return 'FreeFall could not find an active microphone. Connect or enable one in your system settings.'
    case 'NotReadableError':
      return 'The microphone is busy or disconnected. Check the device and try again.'
    default:
      return 'FreeFall could not start recording. Check the microphone under Settings → Voice.'
  }
}

export function useVoiceInput(
  phase: Snapshot['voicePhase'],
  transcript: (text: string, sent: boolean) => void,
) {
  const recording = useRef<MediaRecorder | undefined>(undefined)
  const inFlight = useRef(false)
  const generation = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const [notice, setNotice] = useState('')
  const [opening, setOpening] = useState(false)

  function release() {
    clearTimeout(timer.current)
    const recorder = recording.current
    recording.current = undefined
    if (recorder) {
      recorder.onstop = null
      if (recorder.state !== 'inactive') recorder.stop()
      recorder.stream.getTracks().forEach((track) => track.stop())
    }
  }

  useEffect(() => {
    if (phase === 'idle') release()
  }, [phase])
  useEffect(
    () => () => {
      generation.current++
      release()
    },
    [],
  )

  async function toggle() {
    if (recording.current?.state === 'recording') {
      clearTimeout(timer.current)
      recording.current.stop()
      recording.current.stream.getTracks().forEach((track) => track.stop())
      return
    }
    if (phase !== 'idle' || inFlight.current) return
    const run = ++generation.current
    inFlight.current = true
    setOpening(true)
    setNotice('')
    let stream: MediaStream | undefined
    try {
      const result = await api.request({ type: 'start-voice' })
      if (!result.ok) {
        setNotice(result.error)
        return
      }
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true },
        video: false,
      })
      if (generation.current !== run || document.hidden) {
        stream.getTracks().forEach((track) => track.stop())
        void api.request({ type: 'cancel-voice' })
        return
      }
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm'
      const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 })
      const chunks: Blob[] = []
      recording.current = recorder
      recorder.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data)
      }
      recorder.onerror = () => {
        release()
        setNotice('The microphone stopped unexpectedly. Try again.')
        void api.request({ type: 'cancel-voice' })
      }
      recorder.onstop = async () => {
        release()
        const audio = await new Blob(chunks, { type: 'audio/webm' }).arrayBuffer()
        if (generation.current !== run || document.hidden) {
          void api.request({ type: 'cancel-voice' })
          return
        }
        if (audio.byteLength < 200) {
          setNotice('Hold the recording open while you speak, then press the microphone again.')
          void api.request({ type: 'cancel-voice' })
          return
        }
        try {
          const response = await api.request({ type: 'finish-voice', audio })
          if (generation.current !== run || document.hidden) return
          if (response.ok && response.text) transcript(response.text, Boolean(response.submitted))
          setNotice(response.ok ? (response.notice ?? '') : response.error)
        } catch {
          setNotice('FreeFall could not transcribe the recording.')
        }
      }
      recorder.start()
      timer.current = window.setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop()
        recorder.stream.getTracks().forEach((track) => track.stop())
      }, 25000)
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop())
      release()
      setNotice(microphoneError(error))
      void api.request({ type: 'cancel-voice' })
    } finally {
      inFlight.current = false
      setOpening(false)
    }
  }
  function cancel() {
    generation.current++
    release()
    setNotice('')
    void api.request({ type: 'cancel-voice' })
  }
  return { toggle, cancel, notice, opening }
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
