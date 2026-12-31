import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react'
import { api, ApprovalCard, Badge, Brand, states, type Shared } from './common'
import logo from './assets/logo.webp'
import { useSpeechAudio, useVoiceInput } from './voice'

export function Widget({ state, send }: Shared) {
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const down = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.screenX, y: event.screenY, moved: false }
    void send({ type: 'drag', stage: 'start', x: event.screenX, y: event.screenY })
  }
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current
    if (!start || (!start.moved && Math.hypot(start.x - event.screenX, start.y - event.screenY) < 5))
      return
    start.moved = true
    void send({ type: 'drag', stage: 'move', x: event.screenX, y: event.screenY })
  }
  const end = (event: PointerEvent<HTMLButtonElement>, cancelled = false) => {
    const start = drag.current
    drag.current = null
    if (!start) return
    void send({ type: 'drag', stage: 'end', x: event.screenX, y: event.screenY })
    if (!start.moved && !cancelled) void send({ type: 'toggle' })
  }
  return (
    <button
      className={'widget widget-' + state.status}
      aria-label={'FreeFall widget · ' + states[state.status]}
      title="Open FreeFall"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={(event) => end(event, true)}
      onClick={(event) => {
        if (event.detail === 0) void send({ type: 'toggle' })
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        void send({ type: 'menu' })
      }}
    >
      <span className="widget-ring" aria-hidden="true" />
      <img src={logo} draggable={false} alt="" />
      <span className="widget-dot" aria-hidden="true" />
    </button>
  )
}

export function StatusBubble({ state, send }: Shared) {
  return (
    <div className="status-bubble">
      <span role="status" title={state.label}>
        {state.label}
      </span>
      <button className="danger" onClick={() => void send({ type: 'stop' })}>
        Stop
      </button>
    </div>
  )
}

export function Command({ state, send, error }: Shared) {
  const [text, setText] = useState('')
  const [playbackError, setPlaybackError] = useState('')
  const [playing, setPlaying] = useState(false)
  const [heard, setHeard] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const busy = state.active?.status === 'running'
  const phase = state.voicePhase
  const voice = useVoiceInput(phase, Boolean(state.approval) || playing, (value, sent) => {
    setHeard(value)
    setText(sent ? '' : value)
  })
  const player = useSpeechAudio()
  const reply =
    state.settings.spokenReplies && state.active?.status === 'complete' ? state.active.id : undefined
  useEffect(() => {
    if (!reply || phase === 'transcribing' || voice.speaking || voice.opening || state.approval) return
    let current = true
    setPlaybackError('')
    void api
      .request({ type: 'speak-reply', id: reply })
      .then(async (result) => {
        if (!current || document.hidden) return
        if (!result.ok) {
          setPlaybackError(result.error)
          return
        }
        if (!result.audio) return
        player.current = new Audio(result.audio)
        player.current.onended = () => setPlaying(false)
        player.current.onerror = () => setPlaying(false)
        setPlaying(true)
        await player.current.play()
      })
      .catch(() => {
        if (current) {
          setPlaying(false)
          setPlaybackError('FreeFall could not play the reply.')
        }
      })
    return () => {
      current = false
      player.current?.pause()
      setPlaying(false)
    }
  }, [reply, phase, player, voice.speaking, voice.opening, state.approval])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!text.trim()) return
    if (await send({ type: busy ? 'redirect-task' : 'start', text: text.trim() })) setText('')
  }
  useEffect(() => {
    if (!state.approval) input.current?.focus()
  }, [state.approval, phase])
  if ((phase !== 'idle' || voice.opening) && !state.approval) {
    const caption = voice.opening
      ? 'Starting microphone…'
      : playing
        ? 'Replying…'
        : voice.speaking
          ? 'Hearing you…'
          : phase === 'transcribing'
            ? 'Transcribing…'
            : 'Listening'
    const detail =
      voice.notice ||
      playbackError ||
      (busy ? state.label : state.active?.text === heard ? (state.active?.answer ?? heard) : heard)
    return (
      <main
        className="voice-panel"
        aria-label="FreeFall voice session"
        onKeyDown={(event) => {
          if (event.key === 'Escape') voice.cancel()
        }}
      >
        <div className={'voice-orb' + (voice.speaking ? ' voice-orb-speaking' : '')}>
          <img src={logo} alt="" />
          <span className="voice-mic">
            <span className="mic-shape" />
          </span>
        </div>
        <h1 role="status">{caption}</h1>
        {detail && (
          <p className="voice-transcript" title={detail}>
            {detail}
          </p>
        )}
        <div className="voice-actions">
          {text && !state.settings.voiceAutoSend && (
            <button
              onClick={() => {
                void send({ type: busy ? 'redirect-task' : 'start', text }).then((ok) => {
                  if (ok) setText('')
                })
              }}
            >
              Run command
            </button>
          )}
          <button autoFocus onClick={voice.cancel}>
            End voice session
          </button>
        </div>
      </main>
    )
  }
  return (
    <main
      className="command"
      aria-label="FreeFall command box"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !state.approval) {
          event.preventDefault()
          if (phase !== 'idle') voice.cancel()
          else void send({ type: busy ? 'stop' : 'hide-command' })
        }
      }}
    >
      <header className="command-header">
        <Brand small />
        {state.provider ? (
          <Badge state={state} />
        ) : (
          <span className="command-local">
            <i /> Local
          </span>
        )}
        <button
          className="icon-button"
          aria-label="Turn off FreeFall"
          title="Turn off FreeFall"
          onClick={() => void send({ type: 'power-off' })}
        >
          ⏻
        </button>
        <button
          className="icon-button"
          aria-label="Close command box"
          title="Hide command box"
          onClick={() => void send({ type: 'hide-command' })}
        >
          ×
        </button>
      </header>
      {state.approval ? (
        <ApprovalCard key={state.approval.id} approval={state.approval} send={send} />
      ) : (
        <>
          {busy ? (
            <div className="live" role="status">
              <div className="live-title">
                <i className="live-dot" />
                {state.label}
              </div>
              <ul>
                {state.active?.actions.slice(-3).map((item) => (
                  <li key={item.id}>{item.summary}</li>
                ))}
              </ul>
            </div>
          ) : state.active?.answer ? (
            <p className={'answer' + (state.active.status === 'error' ? ' error' : '')} role="status">
              {state.active.answer}
            </p>
          ) : (
            <div className="command-heading">
              <h1>What can I help with?</h1>
            </div>
          )}
          <form className="composer" onSubmit={(event) => void submit(event)}>
            <input
              ref={input}
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={12000}
              placeholder={busy ? 'Change direction…' : 'Open an app, find a file, or ask a question'}
              aria-label="Task"
            />
            {state.settings.voiceEnabled && (
              <button
                type="button"
                className="icon-button mic"
                aria-label="Start voice session"
                title="Start voice session"
                onClick={() => {
                  setHeard('')
                  void voice.start()
                }}
              >
                <span className="mic-shape" />
              </button>
            )}
            {busy && (
              <button type="button" className="danger" onClick={() => void send({ type: 'stop' })}>
                Stop
              </button>
            )}
            <button
              className="primary send"
              type="submit"
              aria-label={busy ? 'Redirect task' : 'Send command'}
              disabled={!text.trim() || phase !== 'idle'}
            >
              ↑
            </button>
          </form>
          {!busy && !state.active?.answer && phase === 'idle' && (
            <div className="command-quick" aria-label="Quick actions">
              <button onClick={() => void send({ type: 'start', text: 'Open my default browser' })}>
                <span aria-hidden="true">↗</span> Browser
              </button>
              <button
                onClick={() =>
                  void send({
                    type: 'start',
                    text: 'Take a screenshot of my primary display and briefly describe the screen. Do not interact.',
                  })
                }
              >
                <span aria-hidden="true">⌗</span> On my screen
              </button>
              <button onClick={() => void send({ type: 'start', text: 'What time is it?' })}>
                <span aria-hidden="true">◷</span> Time
              </button>
            </div>
          )}
        </>
      )}
      {(error || voice.notice || playbackError) && (
        <p className={error ? 'inline-error' : 'muted small'} role={error ? 'alert' : 'status'}>
          {error || voice.notice || playbackError}
        </p>
      )}
      <footer className="command-footer">
        <button className="link-button" onClick={() => void send({ type: 'show-history' })}>
          Activity
        </button>
        <button className="link-button" onClick={() => void send({ type: 'show-settings' })}>
          Settings
        </button>
        <span>{busy ? 'Esc twice to stop' : state.shortcut}</span>
        {state.approval && (
          <button className="danger" onClick={() => void send({ type: 'stop' })}>
            Stop
          </button>
        )}
      </footer>
    </main>
  )
}
