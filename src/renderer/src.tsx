import { lazy, StrictMode, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Snapshot, View } from '../shared/contracts'
import { api, type Send } from './common'
import { Command, StatusBubble, Widget } from './floating'
import { theme } from './theme'
import './styles.css'

const initialView = (new URLSearchParams(location.search).get('view') ?? 'widget') as View
const Onboarding = lazy(() => import('./panel').then(({ Onboarding }) => ({ default: Onboarding })))
const Panel = lazy(() => import('./panel').then(({ Panel }) => ({ default: Panel })))
function App() {
  const [view, setView] = useState<View>(initialView)
  const [state, setState] = useState<Snapshot>()
  const [error, setError] = useState('')
  const send = useCallback<Send>(async (request) => {
    if (!['drag', 'snapshot'].includes(request.type)) setError('')
    try {
      const result = await api.request(request)
      if (!result.ok) {
        setError(result.error)
        return false
      }
      return true
    } catch {
      setError('FreeFall could not complete the request.')
      return false
    }
  }, [])
  useEffect(() => {
    const stopState = api.subscribe(setState)
    const stopNavigation = api.navigate(setView)
    void api.request({ type: 'snapshot' }).then((result) => {
      if (result.ok) setState(result.snapshot)
    })
    return () => {
      stopState()
      stopNavigation()
    }
  }, [])
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: light)')
    const apply = () => {
      const light =
        state?.settings.appearance === 'light' ||
        (state?.settings.appearance === 'system' && media.matches)
      document.documentElement.dataset.theme = light ? 'light' : 'dark'
      for (const [name, value] of Object.entries(light ? theme.light : theme.dark))
        document.documentElement.style.setProperty('--' + name, value)
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [state?.settings.appearance])
  const spoken = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (
      view !== 'command' ||
      !state?.settings.spokenReplies ||
      state.active?.status !== 'complete' ||
      !state.active.answer ||
      spoken.current === state.active.id
    )
      return
    spoken.current = state.active.id
    speechSynthesis.speak(new SpeechSynthesisUtterance(state.active.answer))
  }, [view, state?.settings.spokenReplies, state?.active])
  if (!state) return null
  if (view === 'widget') return <Widget state={state} send={send} error={error} />
  if (view === 'status') return <StatusBubble state={state} send={send} error={error} />
  if (view === 'command') return <Command state={state} send={send} error={error} />
  if (view === 'onboarding') return <Onboarding state={state} send={send} error={error} />
  return <Panel state={state} send={send} view={view} setView={setView} error={error} />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}>
      <App />
    </Suspense>
  </StrictMode>,
)
