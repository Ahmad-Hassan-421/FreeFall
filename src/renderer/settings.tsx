import { useState } from 'react'
import type { Provider, Settings } from '../shared/contracts'
import { api, elapsed, KeyForm, providerName, Toggle, type Shared } from './common'
import { useSpeechAudio } from './voice'

function ModelChoices({ state, send, provider }: Omit<Shared, 'error'> & { provider: Provider }) {
  const [models, setModels] = useState<string[]>()
  const [notice, setNotice] = useState('')
  const primary = provider === 'gemini' ? 'geminiModel' : 'openrouterModel'
  const fallback = provider === 'gemini' ? 'geminiFallback' : 'openrouterFallback'
  const choices = [
    ...new Set([state.settings[primary], state.settings[fallback], ...(models ?? [])]),
  ].filter(Boolean)
  return (
    <section className="settings-model">
      <div className="actions">
        <strong>{providerName(provider)} models</strong>
        <button
          onClick={async () => {
            setNotice('Loading models…')
            const response = await api.request({ type: 'models', provider })
            if (response.ok) {
              setModels(response.models)
              setNotice(response.models?.length ? '' : 'No eligible models found.')
            } else setNotice(response.error)
          }}
        >
          Refresh models
        </button>
      </div>
      {notice && <p className="small muted">{notice}</p>}
      <div className="form-grid">
        {([primary, fallback] as const).map((field, index) => (
          <label key={field}>
            {index ? 'Fallback model' : 'Primary model'}
            <select
              value={state.settings[field]}
              onChange={(event) =>
                void send({ type: 'settings', settings: { [field]: event.target.value } })
              }
            >
              {index === 1 && <option value="">Skip model fallback</option>}
              {choices.map((value) => (
                <option value={value} key={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </section>
  )
}
export function SettingsView({ state, send }: Omit<Shared, 'error'>) {
  const settings = state.settings
  const update = (patch: Partial<Settings>) => void send({ type: 'settings', settings: patch })
  const [codeCopied, setCodeCopied] = useState(false)
  const [preview, setPreview] = useState('')
  const [previewBusy, setPreviewBusy] = useState(false)
  const speaker = useSpeechAudio()
  async function previewVoice() {
    if (speaker.current && !speaker.current.paused) {
      speaker.current.pause()
      setPreview('')
      return
    }
    setPreviewBusy(true)
    setPreview('Generating a voice sample…')
    try {
      const result = await api.request({ type: 'preview-voice' })
      if (result.ok && result.audio && !document.hidden) {
        speaker.current = new Audio(result.audio)
        speaker.current.onended = () => setPreview('')
        await speaker.current.play()
      }
      setPreview(result.ok ? '' : result.error)
    } catch {
      setPreview('FreeFall could not play the voice sample.')
    } finally {
      setPreviewBusy(false)
    }
  }
  return (
    <div className="settings">
      <section className="surface">
        <h2>Updates</h2>
        <div className="install-row">
          <div>
            <strong>FreeFall {state.update.version}</strong>
            <p role="status">
              {state.update.detail ??
                {
                  idle: 'Check GitHub for a new version.',
                  checking: 'Checking for updates…',
                  current: 'You have the latest version.',
                  available: 'Version ' + state.update.available + ' is available.',
                  downloading: 'Downloading ' + (state.update.progress ?? 0) + '%',
                  ready: 'Version ' + state.update.available + ' is ready to install.',
                  error: 'Could not check for updates.',
                  unavailable: 'Available in the installed Windows build.',
                }[state.update.phase]}
            </p>
          </div>
          {state.update.phase === 'available' ? (
            <button className="primary" onClick={() => void send({ type: 'download-update' })}>
              Download update
            </button>
          ) : state.update.phase === 'ready' ? (
            <button className="primary" onClick={() => void send({ type: 'install-update' })}>
              Restart and install
            </button>
          ) : (
            <button
              disabled={['checking', 'downloading', 'unavailable'].includes(state.update.phase)}
              onClick={() => void send({ type: 'check-update' })}
            >
              Check for updates
            </button>
          )}
        </div>
        {state.update.phase === 'downloading' && (
          <progress aria-label="Update download progress" max={100} value={state.update.progress} />
        )}
      </section>
      <section className="surface">
        <h2>Approvals</h2>
        <label className="field">
          When to ask
          <select
            value={settings.approvalMode}
            onChange={(event) =>
              update({ approvalMode: event.target.value as Settings['approvalMode'] })
            }
          >
            <option value="all">Approve everything</option>
            <option value="basic">Approve all basic commands</option>
            <option value="ask">Ask every time</option>
          </select>
        </label>
        <p className="small muted">
          Opening apps and sites and following ordinary page links count as basic commands. Purchases,
          sends, deletions, and uncertain controls always require your approval.
        </p>
      </section>
      <section className="surface">
        <h2>Voice</h2>
        <Toggle
          label="Microphone commands"
          checked={settings.voiceEnabled}
          onChange={(value) => update({ voiceEnabled: value })}
        />
        <Toggle
          label="Run transcribed commands automatically"
          checked={settings.voiceAutoSend}
          onChange={(value) => update({ voiceAutoSend: value })}
        />
        <Toggle
          label="Speak completed replies"
          checked={settings.spokenReplies}
          onChange={(value) => update({ spokenReplies: value })}
        />
        <label className="field">
          Reply voice
          <select
            value={settings.replyVoice}
            onChange={(event) => update({ replyVoice: event.target.value as Settings['replyVoice'] })}
          >
            <option value="Sulafat">Sulafat · warm</option>
            <option value="Aoede">Aoede · breezy</option>
            <option value="Kore">Kore · firm</option>
          </select>
        </label>
        <button onClick={() => void previewVoice()} disabled={previewBusy}>
          Preview voice
        </button>
        {preview && (
          <p className="small muted" role="status">
            {preview}
          </p>
        )}
        <p className="small muted">
          Start a voice session from the command box. FreeFall sends each command after a pause and keeps
          listening until you end the session. Voice uses your Gemini key and internet connection.
        </p>
        <button onClick={() => void send({ type: 'open-microphone-settings' })}>
          {state.platform === 'win32' ? 'Windows microphone settings' : 'Microphone permissions'}
        </button>
      </section>
      <section className="surface">
        <h2>Chrome</h2>
        <p className="muted" role="status">
          {state.chrome === 'connected'
            ? 'Chrome tab connected.'
            : 'Chrome tab control is disconnected.'}
        </p>
        <p>
          On Windows, FreeFall uses the visible Chrome toolbar. Connect Chrome Link for actions inside
          the page and to select your preferred window when several are open.
        </p>
        <ol>
          <li>Open Chrome extensions, turn on Developer mode, then choose Load unpacked.</li>
          <li>Choose the folder opened by the Extension folder button.</li>
          <li>
            Copy the link code. Open FreeFall Chrome Link from Chrome’s Extensions menu, paste the code,
            and select Connect this tab.
          </li>
        </ol>
        <p className="small muted">
          Already installed the extension? Reload FreeFall Chrome Link on the Chrome extensions page,
          then reconnect your tab.
        </p>
        <div className="actions">
          <button onClick={() => void send({ type: 'chrome-extension-page' })}>
            Open Chrome extensions
          </button>
          <button onClick={() => void send({ type: 'chrome-extension-folder' })}>
            Extension folder
          </button>
          <button onClick={async () => setCodeCopied(await send({ type: 'chrome-copy-code' }))}>
            {codeCopied ? 'Copy link code again' : 'Copy link code'}
          </button>
          {state.chrome === 'connected' && (
            <button onClick={() => void send({ type: 'chrome-disconnect' })}>Disconnect tab</button>
          )}
        </div>
        {codeCopied && (
          <p className="small muted" role="status">
            Link code copied. Paste it into FreeFall Chrome Link within 90 seconds.
          </p>
        )}
      </section>
      <section className="surface">
        <h2>AI providers</h2>
        <Toggle
          label="Prefer faster responses"
          checked={settings.fastResponses}
          onChange={(value) => update({ fastResponses: value })}
        />
        <label className="field">
          Provider order
          <select
            value={settings.provider}
            onChange={(event) => update({ provider: event.target.value as Provider })}
          >
            <option value="gemini">Gemini first, then OpenRouter</option>
            <option value="openrouter">OpenRouter first, then Gemini</option>
          </select>
        </label>
        <button className="primary" onClick={() => void send({ type: 'import-env' })}>
          Import keys from my .env file
        </button>
        <KeyForm provider="gemini" state={state} send={send} />
        <KeyForm provider="openrouter" state={state} send={send} />
        <ModelChoices provider="gemini" state={state} send={send} />
        <ModelChoices provider="openrouter" state={state} send={send} />
      </section>
      <section className="surface">
        <h2>Today’s usage</h2>
        {(['gemini', 'openrouter'] as const).map((provider) => (
          <div className="usage" key={provider}>
            <strong>{providerName(provider)}</strong>
            <span>{state.usage[provider].count} requests</span>
            <small>
              Resets {elapsed(state.usage[provider].reset)}
              {state.usage[provider].cooldown &&
                ' · cooldown until ' + elapsed(state.usage[provider].cooldown!)}
            </small>
          </div>
        ))}
        <p className="small muted">
          Gemini quotas depend on the project. OpenRouter free-model limits depend on the account and
          current capacity.
        </p>
      </section>
      <section className="surface">
        <h2>Desktop widget</h2>
        <Toggle
          label="Launch at sign-in"
          checked={settings.launchAtLogin}
          onChange={(value) => update({ launchAtLogin: value })}
        />
        <div className="form-grid">
          <label>
            Widget size
            <select
              value={settings.widgetSize}
              onChange={(event) => update({ widgetSize: Number(event.target.value) })}
            >
              <option value="56">Compact</option>
              <option value="64">Default</option>
              <option value="80">Large</option>
              <option value="96">Extra large</option>
            </select>
          </label>
          <label>
            Theme
            <select
              value={settings.appearance}
              onChange={(event) => update({ appearance: event.target.value as Settings['appearance'] })}
            >
              <option value="system">System</option>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </label>
        </div>
        <div className="form-grid">
          <label>
            Command shortcut
            <select
              value={settings.shortcutStyle}
              onChange={(event) =>
                update({ shortcutStyle: event.target.value as Settings['shortcutStyle'] })
              }
            >
              <option value="shift">{state.platform === 'darwin' ? 'Cmd' : 'Ctrl'}+Shift+Space</option>
              <option value="alt">{state.platform === 'darwin' ? 'Cmd' : 'Ctrl'}+Alt+Space</option>
            </select>
          </label>
          <label>
            Desktop action speed
            <select
              value={settings.actionSpeed}
              onChange={(event) =>
                update({ actionSpeed: event.target.value as Settings['actionSpeed'] })
              }
            >
              <option value="deliberate">Deliberate</option>
              <option value="balanced">Balanced</option>
              <option value="fast">Fast</option>
            </select>
          </label>
        </div>
        <div className="shortcuts">
          <span>
            Open command box <kbd>{state.shortcut}</kbd>
          </span>
          <span>
            Stop immediately <kbd>{state.killShortcut}</kbd> or Esc twice
          </span>
          <span>
            Take the desktop pointer <kbd>Space</kbd> while the orange ring is visible
          </span>
        </div>
      </section>
      <section className="surface">
        <h2>Privacy and limits</h2>
        <Toggle
          label="Ask before taking a local screenshot"
          checked={settings.askScreenshot}
          onChange={(value) => update({ askScreenshot: value })}
        />
        <div className="form-grid">
          <label>
            Screenshot size
            <select
              value={settings.screenshotSize}
              onChange={(event) => update({ screenshotSize: Number(event.target.value) })}
            >
              <option value="640">640 px</option>
              <option value="960">960 px</option>
              <option value="1280">1280 px</option>
              <option value="1920">1920 px</option>
            </select>
          </label>
          <NumberField
            label="Steps per task"
            value={settings.maxSteps}
            max={80}
            onChange={(value) => update({ maxSteps: value })}
          />
          <NumberField
            label="Minutes per task"
            value={settings.maxMinutes}
            max={60}
            onChange={(value) => update({ maxMinutes: value })}
          />
        </div>
        <div className="install-row">
          <div>
            <strong>Scratch folder</strong>
            <p>{state.scratch}</p>
          </div>
          <button onClick={() => void send({ type: 'choose-scratch' })}>Change folder</button>
        </div>
        <p>
          <strong>Allowed folders</strong>
        </p>
        {state.allowedFolders.map((path) => (
          <div className="routine" key={path}>
            <span>{path}</span>
            <button onClick={() => void send({ type: 'remove-folder', path })}>Remove</button>
          </div>
        ))}
        <button onClick={() => void send({ type: 'choose-folder' })}>Add folder</button>
        <div className="actions history-controls">
          <button onClick={() => void send({ type: 'open-logs' })}>Open logs folder</button>
          <button className="danger" onClick={() => void send({ type: 'clear-history' })}>
            Clear history
          </button>
        </div>
      </section>
      <section className="surface">
        <h2>Memory</h2>
        <p className="muted">
          FreeFall keeps encrypted screen notes and verified control locations on this device. Capture
          images are discarded after local processing.
        </p>
        <button onClick={() => void send({ type: 'clear-screen-memory' })}>Clear screen memory</button>
        <p className="muted">Your personal notes also stay on this device.</p>
        <textarea
          defaultValue={settings.memory}
          aria-label="What FreeFall should remember"
          maxLength={4000}
          onBlur={(event) => {
            if (event.target.value !== settings.memory) update({ memory: event.target.value })
          }}
          placeholder="What should FreeFall remember?"
        />
      </section>
    </div>
  )
}
function NumberField({
  label,
  value,
  max,
  onChange,
}: {
  label: string
  value: number
  max: number
  onChange: (value: number) => void
}) {
  return (
    <label>
      {label}
      <input
        key={value}
        type="number"
        min={1}
        max={max}
        defaultValue={value}
        onBlur={(event) => {
          const number = event.target.valueAsNumber
          if (Number.isInteger(number) && number >= 1 && number <= max && number !== value)
            onChange(number)
          else event.target.value = String(value)
        }}
      />
    </label>
  )
}
