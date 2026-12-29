import { useEffect, useState, type FormEvent } from 'react'
import type { API, Approval, Provider, Request, Snapshot } from '../shared/contracts'
import logo from './assets/logo.webp'
declare global {
  interface Window {
    api: API
  }
}
export const api = window.api
export const providerName = (provider?: Provider) =>
  provider === 'gemini' ? 'Gemini' : provider === 'openrouter' ? 'OpenRouter' : 'FreeFall'
export const states = {
  off: 'Off',
  ready: 'Ready',
  listening: 'Listening',
  working: 'Working',
  'needs-you': 'Needs you',
  error: 'Error',
}
export const elapsed = (time: number) =>
  new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
export type Send = (request: Request) => Promise<boolean>
export type Shared = { state: Snapshot; send: Send; error: string }

export function Brand({ small = false }: { small?: boolean }) {
  return (
    <div className={'brand' + (small ? ' brand-small' : '')}>
      <img src={logo} alt="" />
      <span>FreeFall</span>
    </div>
  )
}
export function Badge({ state }: { state: Snapshot }) {
  return (
    <span className={'provider state-' + state.status}>
      <i />
      {providerName(state.provider ?? state.settings.provider)}
      {state.failsafe ? ' · failsafe' : ''}
    </span>
  )
}
export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="toggle-row">
      <span>{label}</span>
      <input
        role="switch"
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <i />
    </label>
  )
}
export function ApprovalCard({ approval, send }: { approval: Approval; send: Send }) {
  const [value, setValue] = useState('')
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    const timeout = setTimeout(
      () => setEnabled(true),
      Math.max(0, 620 - (Date.now() - approval.createdAt)),
    )
    return () => clearTimeout(timeout)
  }, [approval.createdAt])
  const decide = (decision: 'approve' | 'deny' | 'takeover' | 'continue') =>
    void send({
      type: 'answer',
      id: approval.id,
      decision,
      ...(approval.kind === 'question' && decision === 'continue' && value.trim()
        ? { text: value.trim() }
        : {}),
    })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (enabled) decide(approval.kind === 'risk' ? 'approve' : 'continue')
  }
  return (
    <form
      className="approval"
      onSubmit={submit}
      tabIndex={-1}
      autoFocus
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          decide('deny')
        }
        if (event.key === 'Enter' && event.target === event.currentTarget) submit(event)
      }}
    >
      <span className="risk-label">
        {approval.kind === 'risk' ? 'Approval required' : 'Waiting for you'}
      </span>
      <h2>{approval.title}</h2>
      <p>{approval.detail}</p>
      {approval.target && <div className="target">{approval.target}</div>}
      {approval.kind === 'question' && (
        <input
          aria-label="Your answer"
          value={value}
          maxLength={12000}
          onChange={(event) => setValue(event.target.value)}
          autoFocus
        />
      )}
      <div className="actions">
        <button
          type="submit"
          className="primary"
          disabled={!enabled || (approval.kind === 'question' && !value.trim())}
        >
          {approval.kind === 'risk' ? 'Approve' : 'Continue'}
        </button>
        <button type="button" onClick={() => decide('deny')}>
          {approval.kind === 'risk' ? 'Deny' : 'Stop'}
        </button>
        {approval.kind === 'risk' && approval.allowTakeover && (
          <button type="button" onClick={() => decide('takeover')}>
            Take over
          </button>
        )}
      </div>
    </form>
  )
}
export function KeyForm({ provider, state, send }: { provider: Provider; state: Snapshot; send: Send }) {
  const [value, setValue] = useState('')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(false)
  return (
    <section className="key-card">
      <header>
        <strong>{providerName(provider)}</strong>
        <span className={state.keys[provider] ? 'success' : 'muted'}>
          {state.keys[provider] ?? 'Key needed'}
        </span>
      </header>
      <form
        className="actions"
        onSubmit={async (event) => {
          event.preventDefault()
          if (await send({ type: 'save-key', provider, value })) {
            setValue('')
            setNotice('Saved to local encrypted storage.')
          }
        }}
      >
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-label={providerName(provider) + ' API key'}
          placeholder="Paste an API key"
          value={value}
          maxLength={512}
          onChange={(event) => setValue(event.target.value)}
        />
        <button type="submit" disabled={!value.trim()}>
          Save
        </button>
        <button
          type="button"
          disabled={loading || !state.keys[provider]}
          onClick={async () => {
            setLoading(true)
            setNotice('')
            const result = await api.request({ type: 'test-key', provider })
            setNotice(result.ok ? (result.text ?? 'Connection verified.') : result.error)
            setLoading(false)
          }}
        >
          {loading ? 'Testing…' : 'Test'}
        </button>
      </form>
      {notice && (
        <p className="small muted" role="status">
          {notice}
        </p>
      )}
    </section>
  )
}
