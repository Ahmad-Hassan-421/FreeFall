import { z } from 'zod'

export const provider = z.enum(['gemini', 'openrouter'])
export type Provider = z.infer<typeof provider>
const model = z
  .string()
  .trim()
  .max(160)
  .regex(/^[\w./:-]*$/)
const id = z.string().uuid()
const note = z.string().trim().min(1).max(12000)
export const approvalMode = z.enum(['all', 'basic', 'ask'])
export type ApprovalMode = z.infer<typeof approvalMode>
export const replyVoice = z.enum(['Sulafat', 'Aoede', 'Kore'])
export const settingsSchema = z
  .object({
    provider,
    geminiModel: model,
    geminiFallback: model,
    openrouterModel: model,
    openrouterFallback: model,
    maxSteps: z.number().int().min(1).max(80),
    maxMinutes: z.number().int().min(1).max(60),
    screenshotSize: z.number().int().min(640).max(1920),
    askScreenshot: z.boolean(),
    launchAtLogin: z.boolean(),
    startOn: z.boolean(),
    voiceEnabled: z.boolean(),
    spokenReplies: z.boolean(),
    approvalMode,
    replyVoice,
    voiceAutoSend: z.boolean(),
    fastResponses: z.boolean(),
    actionSpeed: z.enum(['deliberate', 'balanced', 'fast']),
    shortcutStyle: z.enum(['shift', 'alt']),
    widgetSize: z.number().int().min(56).max(96),
    memory: z.string().max(4000),
    appearance: z.enum(['system', 'dark', 'light']),
  })
  .strict()
export type Settings = z.infer<typeof settingsSchema>

export const requestSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.enum([
        'snapshot',
        'toggle',
        'menu',
        'hide-command',
        'show-history',
        'show-settings',
        'choose-folder',
        'choose-scratch',
        'import-env',
        'finish-onboarding',
        'stop',
        'clear-history',
        'clear-screen-memory',
        'open-logs',
        'open-permissions',
        'open-microphone-settings',
        'main-close',
        'start-voice',
        'cancel-voice',
        'preview-voice',
        'chrome-extension-folder',
        'chrome-extension-page',
        'chrome-copy-code',
        'chrome-disconnect',
        'power-off',
        'clear-annotations',
        'check-update',
        'download-update',
        'install-update',
      ]),
    })
    .strict(),
  z.object({ type: z.literal('start'), text: note }).strict(),
  z.object({ type: z.literal('redirect-task'), text: note }).strict(),
  z
    .object({
      type: z.literal('finish-voice'),
      audio: z
        .instanceof(ArrayBuffer)
        .refine((audio) => audio.byteLength >= 200 && audio.byteLength <= 2_000_000),
    })
    .strict(),
  z.object({ type: z.literal('speak-reply'), id }).strict(),
  z
    .object({
      type: z.literal('answer'),
      id,
      decision: z.enum(['approve', 'deny', 'takeover', 'continue']),
      text: note.optional(),
    })
    .strict(),
  z.object({ type: z.literal('settings'), settings: settingsSchema.partial() }).strict(),
  z.object({ type: z.literal('remove-folder'), path: z.string().max(2048) }).strict(),
  z.object({ type: z.literal('save-key'), provider, value: z.string().trim().min(1).max(512) }).strict(),
  z.object({ type: z.enum(['test-key', 'models']), provider }).strict(),
  z
    .object({
      type: z.literal('drag'),
      stage: z.enum(['start', 'move', 'end']),
      x: z.number().int(),
      y: z.number().int(),
    })
    .strict(),
  z
    .object({ type: z.literal('save-routine'), name: z.string().trim().min(1).max(80), text: note })
    .strict(),
  z.object({ type: z.literal('delete-routine'), id }).strict(),
])
export type Request = z.infer<typeof requestSchema>

export type Status = 'off' | 'ready' | 'listening' | 'working' | 'needs-you' | 'error'
export type View = 'widget' | 'command' | 'status' | 'history' | 'settings' | 'onboarding'
export type Approval = {
  id: string
  kind: 'risk' | 'question' | 'takeover' | 'limit'
  title: string
  detail: string
  target?: string
  allowTakeover?: boolean
  createdAt: number
}
export type Activity = {
  id: number
  at: number
  tool: string
  summary: string
  result?: string
  provider?: Provider
  model?: string
}
export type Conversation = {
  id: string
  text: string
  answer?: string
  started: number
  status: 'running' | 'complete' | 'stopped' | 'error'
  localOnly?: boolean
  actions: Activity[]
}
export type Routine = { id: string; name: string; text: string }
export type UpdateState = {
  version: string
  phase:
    'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'error' | 'unavailable'
  available?: string
  progress?: number
  detail?: string
}
export type Snapshot = {
  status: Status
  enabled: boolean
  label: string
  provider?: Provider
  failsafe?: boolean
  approval?: Approval
  active?: Conversation
  history: Conversation[]
  settings: Settings
  allowedFolders: string[]
  scratch: string
  keys: Partial<Record<Provider, string>>
  routines: Routine[]
  usage: Record<Provider, { count: number; reset: number; cooldown?: number }>
  update: UpdateState
  chrome: 'inactive' | 'waiting' | 'connected'
  voicePhase: 'idle' | 'recording' | 'transcribing'
  onboarding: boolean
  platform: string
  permissions: { screen: boolean; input: boolean }
  shortcut: string
  killShortcut: string
}
export type Result =
  | {
      ok: true
      snapshot?: Snapshot
      models?: string[]
      text?: string
      audio?: string
      submitted?: boolean
      notice?: string
    }
  | { ok: false; error: string }
export type API = {
  request: (request: Request) => Promise<Result>
  subscribe: (listener: (snapshot: Snapshot) => void) => () => void
  navigate: (listener: (view: View) => void) => () => void
}
