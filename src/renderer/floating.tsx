import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react'
import { api, ApprovalCard, Badge, Brand, states, type Shared } from './common'
import logo from './assets/logo.webp'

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
  const [hint, setHint] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const busy = state.status === 'working'
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!text.trim()) return
    setHint('')
    if (await send({ type: busy ? 'redirect-task' : 'start', text: text.trim() })) setText('')
  }
  useEffect(() => {
    if (!state.approval) input.current?.focus()
  }, [state.approval])
  const dictate = async () => {
    input.current?.focus()
    const result = await api.request({ type: 'dictate' })
    setHint(result.ok ? (result.text ?? '') : result.error)
  }
  return (
    <main
      className="command"
      aria-label="FreeFall command box"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !state.approval) {
          event.preventDefault()
          void send({ type: busy ? 'stop' : 'hide-command' })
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
              onChange={(event) => {
                setText(event.target.value)
                setHint('')
              }}
              maxLength={12000}
              placeholder={busy ? 'Change direction…' : 'Open an app, find a file, or ask a question'}
              aria-label="Task"
            />
            {state.settings.voiceEnabled && (
              <button
                type="button"
                className="icon-button mic"
                aria-label="Dictate a command"
                title={state.platform === 'win32' ? 'Windows voice typing' : 'System dictation'}
                onClick={() => void dictate()}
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
              disabled={!text.trim()}
            >
              ↑
            </button>
          </form>
          {!busy && !state.active?.answer && (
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
      {(error || hint) && (
        <p className={error ? 'inline-error' : 'muted small'} role={error ? 'alert' : undefined}>
          {error || hint}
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
