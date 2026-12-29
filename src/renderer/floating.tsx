import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react'
import { motion } from 'framer-motion'
import { api, ApprovalCard, Badge, Brand, providerName, states, type Shared } from './common'
import { useVoice } from './voice'
import logo from './assets/logo.webp'

type FloatingProps = Shared & { onError: (value: string) => void }
export function Widget({ state, send, error, onError }: FloatingProps) {
  const press = useRef<{
    x: number
    y: number
    dragged: boolean
    held: boolean
    timer?: ReturnType<typeof setTimeout>
  } | null>(null)
  const voice = useVoice(api, state.status === 'listening', onError)
  const down = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const start = {
      x: event.screenX,
      y: event.screenY,
      dragged: false,
      held: false,
      timer: undefined as ReturnType<typeof setTimeout> | undefined,
    }
    press.current = start
    if (state.settings.voiceEnabled && !['working', 'needs-you'].includes(state.status))
      start.timer = setTimeout(() => {
        if (!start.dragged) {
          start.held = true
          void voice.begin()
        }
      }, 410)
    void send({ type: 'drag', stage: 'start', x: start.x, y: start.y })
  }
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const start = press.current
    if (!start || start.held) return
    if (Math.hypot(start.x - event.screenX, start.y - event.screenY) > 5) start.dragged = true
    if (!start.dragged) return
    clearTimeout(start.timer)
    void send({ type: 'drag', stage: 'move', x: event.screenX, y: event.screenY })
  }
  const up = (event: PointerEvent<HTMLButtonElement>, cancelled = false) => {
    const start = press.current
    press.current = null
    if (!start) return
    clearTimeout(start.timer)
    void send({ type: 'drag', stage: 'end', x: event.screenX, y: event.screenY })
    if (start.held) void voice.release(!cancelled)
    else if (!cancelled && !start.dragged) void send({ type: 'toggle' })
  }
  const tooltip =
    error ||
    states[state.status] +
      ' · ' +
      providerName(state.provider ?? state.settings.provider) +
      (state.failsafe ? ' (failsafe)' : '') +
      (state.status === 'error' || state.status === 'working' ? ' · ' + state.label : '')
  return (
    <button
      className={'widget widget-' + state.status}
      aria-label={'FreeFall widget · ' + states[state.status]}
      title={tooltip}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={(event) => up(event, true)}
      onClick={(event) => {
        if (event.detail === 0) void send({ type: 'toggle' })
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        void send({ type: 'menu' })
      }}
    >
      <motion.span
        className="widget-ring"
        animate={
          state.status === 'working'
            ? { rotate: 360 }
            : state.status === 'listening'
              ? { scale: [1, 1.04 + voice.level * 0.2, 1], opacity: [0.65, 1, 0.65] }
              : { rotate: 0, scale: 1 }
        }
        transition={
          state.status === 'working' || state.status === 'listening'
            ? { repeat: Infinity, duration: 1.65, ease: 'linear' }
            : { duration: 0.25 }
        }
      />
      <img src={logo} draggable={false} alt="" />
      <span className="widget-dot" />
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
export function Command({ state, send, error, onError }: FloatingProps) {
  const [text, setText] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const voice = useVoice(api, state.status === 'listening', onError)
  const busy = ['working', 'listening', 'needs-you'].includes(state.status)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (text.trim() && (await send({ type: 'start', text: text.trim() }))) setText('')
  }
  useEffect(() => {
    if (!busy) input.current?.focus()
  }, [busy])
  return (
    <main
      className="command"
      aria-label="FreeFall command box"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !state.approval) {
          event.preventDefault()
          void send({ type: 'hide-command' })
        }
      }}
    >
      <header className="command-header">
        <Brand small />
        <Badge state={state} />
        <button
          className="icon-button"
          aria-label="Close command box"
          onClick={() => void send({ type: 'hide-command' })}
        >
          ×
        </button>
      </header>
      {state.approval ? (
        <ApprovalCard key={state.approval.id} approval={state.approval} send={send} />
      ) : (
        <>
          {state.active?.answer && !busy && (
            <p className={'answer' + (state.active.status === 'error' ? ' error' : '')} role="status">
              {state.active.answer}
            </p>
          )}
          {busy && (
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
          )}
          <form className="composer" onSubmit={(event) => void submit(event)}>
            <input
              ref={input}
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={12000}
              placeholder={state.status === 'listening' ? 'Listening…' : 'Ask FreeFall to do something'}
              aria-label="Task"
              disabled={busy}
            />
            {state.settings.voiceEnabled && (
              <button
                type="button"
                className={'icon-button mic' + (voice.recording ? ' recording' : '')}
                aria-label="Hold to speak"
                title="Hold to speak"
                disabled={busy && state.status !== 'listening'}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId)
                  void voice.begin()
                }}
                onPointerUp={() => void voice.release(true)}
                onPointerCancel={() => void voice.release(false)}
                onKeyDown={(event) => {
                  if (event.key === ' ' && !event.repeat) {
                    event.preventDefault()
                    void voice.begin()
                  }
                }}
                onKeyUp={(event) => {
                  if (event.key === ' ') {
                    event.preventDefault()
                    void voice.release(true)
                  }
                }}
              >
                <span className="mic-shape" />
              </button>
            )}
            {busy ? (
              <button type="button" className="danger" onClick={() => void send({ type: 'stop' })}>
                Stop
              </button>
            ) : (
              <button
                className="primary send"
                type="submit"
                aria-label="Send command"
                disabled={!text.trim()}
              >
                ↑
              </button>
            )}
          </form>
        </>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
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
