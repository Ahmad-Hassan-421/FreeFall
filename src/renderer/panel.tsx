import { useState } from 'react'
import type { Conversation, View } from '../shared/contracts'
import {
  ApprovalCard,
  Badge,
  Brand,
  elapsed,
  KeyForm,
  providerName,
  states,
  Toggle,
  type Send,
  type Shared,
} from './common'
import logo from './assets/logo.webp'
import { SettingsView } from './settings'

export function Onboarding({ state, send, error }: Shared) {
  const [step, setStep] = useState(0)
  const steps =
    state.platform === 'darwin'
      ? ['Welcome', 'AI providers', 'Privacy', 'Permissions', 'Launch']
      : ['Welcome', 'AI providers', 'Privacy', 'Launch']
  const current = steps[step]
  return (
    <main className="setup">
      <div className="titlebar">
        <Brand small />
      </div>
      <div className="setup-shell">
        <aside className="setup-aside">
          <div className="setup-image">
            <img src={logo} alt="FreeFall logo" />
          </div>
          <p className="setup-title">Your desktop assistant</p>
          <nav aria-label="Setup progress">
            {steps.map((item, index) => (
              <span className={index === step ? 'selected' : index < step ? 'done' : ''} key={item}>
                <i />
                {item}
              </span>
            ))}
          </nav>
        </aside>
        <section className="setup-content">
          {current === 'Welcome' && (
            <>
              <h1>Meet FreeFall</h1>
              <p>Open apps, find files, and work in a dedicated browser from a floating widget.</p>
              <div className="info-block">
                <strong>Open the command box anywhere</strong>
                <kbd>{state.shortcut}</kbd>
              </div>
              <div className="info-block">
                <strong>Stop an active task</strong>
                <kbd>Esc twice</kbd>
              </div>
            </>
          )}
          {current === 'AI providers' && (
            <>
              <h1>Connect your providers</h1>
              <p>
                Use API keys from free-tier accounts. Import the credentials you already have or paste
                each key.
              </p>
              <button className="primary" onClick={() => void send({ type: 'import-env' })}>
                Import keys from my .env file
              </button>
              <KeyForm provider="gemini" state={state} send={send} />
              <KeyForm provider="openrouter" state={state} send={send} />
            </>
          )}
          {current === 'Privacy' && (
            <>
              <h1>Choose what you share</h1>
              <p>
                Gemini’s free tier may use prompts and screenshots to improve its models, including human
                review. FreeFall requests providers that deny data collection on OpenRouter.
              </p>
              <p>
                History stays in a local SQLite file. Site and file content FreeFall reads may go to the
                active AI provider as part of your task.
              </p>
              <Toggle
                label="Ask before sharing desktop screenshots"
                checked={state.settings.askScreenshot}
                onChange={(checked) =>
                  void send({ type: 'settings', settings: { askScreenshot: checked } })
                }
              />
            </>
          )}
          {current === 'Permissions' && (
            <>
              <h1>Allow desktop controls</h1>
              <p>
                macOS needs Screen Recording for screenshots and Accessibility for keyboard and mouse
                control.
              </p>
              <p>
                Screen Recording · {state.permissions.screen ? 'Allowed' : 'Permission needed'}
                <br />
                Accessibility · {state.permissions.input ? 'Allowed' : 'Permission needed'}
              </p>
              <button onClick={() => void send({ type: 'open-permissions' })}>
                Open System Settings
              </button>
            </>
          )}
          {current === 'Launch' && (
            <>
              <h1>Start from the desktop</h1>
              <p>
                The logo widget appears at the edge of your desktop and can be dragged to another spot.
                Click it to start your first task.
              </p>
              <Toggle
                label="Launch at sign-in"
                checked={state.settings.launchAtLogin}
                onChange={(checked) =>
                  void send({ type: 'settings', settings: { launchAtLogin: checked } })
                }
              />
              <div className="example">
                <span>Try your first command</span>
                <strong>“What time is it?”</strong>
              </div>
            </>
          )}
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <div className="setup-footer actions">
            {step > 0 && <button onClick={() => setStep((index) => index - 1)}>Back</button>}
            <button
              className="primary"
              onClick={() =>
                current === 'Launch'
                  ? void send({ type: 'finish-onboarding' })
                  : setStep((index) => index + 1)
              }
            >
              {current === 'Launch' ? 'Show FreeFall' : 'Continue'}
            </button>
          </div>
        </section>
      </div>
    </main>
  )
}

export function Panel({
  state,
  send,
  view,
  setView,
  error,
}: Shared & { view: View; setView: (view: View) => void }) {
  return (
    <main className="panel">
      <div className="titlebar">
        <Brand small />
      </div>
      <nav className="rail" aria-label="FreeFall navigation">
        <button className={view === 'history' ? 'selected' : ''} onClick={() => setView('history')}>
          <span aria-hidden="true">◷</span> Activity
        </button>
        <button className={view === 'settings' ? 'selected' : ''} onClick={() => setView('settings')}>
          <span aria-hidden="true">⚙</span> Settings
        </button>
        <div className="rail-footer">
          <Badge state={state} />
          <small>{states[state.status]}</small>
          {['working', 'needs-you', 'listening'].includes(state.status) && (
            <button className="danger" onClick={() => void send({ type: 'stop' })}>
              Stop task
            </button>
          )}
        </div>
      </nav>
      <div className="panel-content">
        <header className="panel-heading">
          <div>
            <h1>{view === 'settings' ? 'Settings' : 'Activity'}</h1>
            <p>
              {view === 'settings'
                ? 'Manage providers, widget, and privacy.'
                : 'Recent tasks, actions, and saved routines.'}
            </p>
          </div>
          <button className="primary" onClick={() => void send({ type: 'toggle' })}>
            Open command box
          </button>
        </header>
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        {state.approval && (
          <ApprovalCard key={state.approval.id} approval={state.approval} send={send} />
        )}
        {view === 'settings' ? (
          <SettingsView state={state} send={send} />
        ) : (
          <History state={state} send={send} error="" />
        )}
      </div>
    </main>
  )
}
function History({ state, send }: Shared) {
  const records = state.active?.status === 'running' ? [state.active, ...state.history] : state.history
  const [selected, setSelected] = useState<string>()
  const item = records.find(({ id }) => id === selected) ?? records[0]
  const [routineName, setRoutineName] = useState('')
  return (
    <>
      <div className="quick-actions">
        <button onClick={() => void send({ type: 'start', text: 'What time is it?' })}>
          <strong>What time is it?</strong>
          <small>Check the local time</small>
        </button>
        <button
          onClick={() =>
            void send({
              type: 'start',
              text: 'Take a screenshot of my primary display and briefly tell me what is on screen. Do not interact.',
            })
          }
        >
          <strong>What’s on my screen?</strong>
          <small>Capture and summarize</small>
        </button>
      </div>
      <div className="history-layout">
        <section className="surface">
          <h2>Recent tasks</h2>
          {records.length === 0 ? (
            <p className="muted">Your tasks will appear here.</p>
          ) : (
            records.map((record) => (
              <button
                className={'history-item' + (record.id === item?.id ? ' selected' : '')}
                key={record.id}
                onClick={() => setSelected(record.id)}
              >
                <strong>{record.text}</strong>
                <small>
                  {new Date(record.started).toLocaleDateString()} · {record.status}
                </small>
              </button>
            ))
          )}
        </section>
        <section className="surface">
          <h2>Task details</h2>
          {item ? (
            <TaskDetails record={item} send={send} />
          ) : (
            <p className="muted">Open a task to see the actions FreeFall took.</p>
          )}
        </section>
      </div>
      <section className="surface routines">
        <h2>Saved routines</h2>
        {state.routines.length === 0 && (
          <p className="muted">Save a past task to run it again from here.</p>
        )}
        {state.routines.map((routine) => (
          <div className="routine" key={routine.id}>
            <span>{routine.name}</span>
            <button onClick={() => void send({ type: 'start', text: routine.text })}>Run</button>
            <button onClick={() => void send({ type: 'delete-routine', id: routine.id })}>Remove</button>
          </div>
        ))}
        {item && (
          <form
            className="actions routine-form"
            onSubmit={async (event) => {
              event.preventDefault()
              if (
                routineName.trim() &&
                (await send({ type: 'save-routine', name: routineName.trim(), text: item.text }))
              )
                setRoutineName('')
            }}
          >
            <input
              aria-label="Routine name"
              placeholder="Name this task"
              maxLength={80}
              value={routineName}
              onChange={(event) => setRoutineName(event.target.value)}
            />
            <button type="submit" disabled={!routineName.trim()}>
              Save selected task
            </button>
          </form>
        )}
      </section>
    </>
  )
}
function TaskDetails({ record, send }: { record: Conversation; send: Send }) {
  return (
    <div className="task-details">
      <strong>{record.text}</strong>
      {record.answer && <p>{record.answer}</p>}
      <button
        disabled={record.status === 'running'}
        onClick={() => void send({ type: 'start', text: record.text })}
      >
        Run again
      </button>
      {record.actions.map((action) => (
        <div className="action" key={action.id}>
          <span className="action-time">
            {elapsed(action.at)}
            {action.provider && ' · ' + providerName(action.provider)}
            {action.model && ' · ' + action.model}
          </span>
          <strong>{action.summary}</strong>
          {action.result && <p>{action.result}</p>}
          {action.image && (
            <details>
              <summary>Screenshot</summary>
              <img src={action.image} alt="Screenshot captured during this task" />
            </details>
          )}
        </div>
      ))}
    </div>
  )
}
