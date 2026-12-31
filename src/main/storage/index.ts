import Database from 'better-sqlite3'
import { app, safeStorage } from 'electron'
import { parse } from 'dotenv'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  settingsSchema,
  type Activity,
  type Conversation,
  type Provider,
  type Routine,
  type Settings,
} from '../../shared/contracts'

const names = { gemini: 'GEMINI_API_KEY', openrouter: 'OPENROUTER_API_KEY' } as const
const safeKey = /^[a-zA-Z0-9_.-]{12,512}$/

export function loadDevelopmentEnv() {
  if (app.isPackaged) return {}
  const path = ['.env', '.env.txt'].map((name) => join(app.getAppPath(), name)).find(existsSync)
  return path ? parse(readFileSync(path)) : {}
}

export class Storage {
  readonly root = app.getPath('userData')
  readonly db: Database.Database
  private readonly defaults: Settings
  private readonly development = loadDevelopmentEnv()
  private localMemory = ''

  constructor() {
    mkdirSync(this.root, { recursive: true, mode: 0o700 })
    this.db = new Database(join(this.root, 'freefall.sqlite'))
    if (process.platform !== 'win32') chmodSync(join(this.root, 'freefall.sqlite'), 0o600)
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('foreign_keys = ON')
    this.db.pragma('secure_delete = ON')
    this.migrate()
    const env = this.development
    const number = (value: string | undefined, fallback: number, max: number) =>
      Math.max(1, Math.min(max, parseInt(value ?? '', 10) || fallback))
    this.defaults = {
      provider: env.AI_PRIMARY_PROVIDER === 'openrouter' ? 'openrouter' : 'gemini',
      geminiModel: env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
      geminiFallback: env.GEMINI_FALLBACK_MODEL || 'gemini-3.8-flash',
      openrouterModel: env.OPENROUTER_MODEL || 'google/gemma-4-31b-it:free',
      openrouterFallback: env.OPENROUTER_FALLBACK_MODEL || 'openrouter/free',
      maxSteps: number(env.AGENT_MAX_STEPS, 40, 80),
      maxMinutes: number(env.AGENT_MAX_MINUTES, 15, 60),
      screenshotSize: 1280,
      askScreenshot: false,
      launchAtLogin: true,
      startOn: false,
      voiceEnabled: true,
      spokenReplies: false,
      approvalMode: 'basic',
      replyVoice: 'Sulafat',
      voiceAutoSend: true,
      fastResponses: true,
      actionSpeed: 'balanced',
      shortcutStyle: 'shift',
      widgetSize: 64,
      memory: '',
      appearance: 'system',
    }
    this.db.prepare("UPDATE conversations SET status = 'stopped' WHERE status = 'running'").run()
  }

  private migrate() {
    const version = Number(this.db.pragma('user_version', { simple: true }))
    if (version === 0)
      this.db.transaction(() => {
        this.db.exec(`
        CREATE TABLE settings (key TEXT PRIMARY KEY, data TEXT NOT NULL);
        CREATE TABLE conversations (
          id TEXT PRIMARY KEY, started INTEGER NOT NULL, status TEXT NOT NULL
        );
        CREATE TABLE messages (
          conversation TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
          role TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (conversation, role)
        );
        CREATE TABLE actions_log (
          id INTEGER PRIMARY KEY, conversation TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
          at INTEGER NOT NULL, tool TEXT NOT NULL, summary TEXT NOT NULL, result TEXT,
          provider TEXT, model TEXT, image TEXT
        );
        CREATE INDEX actions_by_conversation ON actions_log(conversation, id);
        CREATE TABLE usage (day INTEGER NOT NULL, provider TEXT NOT NULL, count INTEGER NOT NULL,
          PRIMARY KEY(day, provider));
        CREATE TABLE routines (id TEXT PRIMARY KEY, name TEXT NOT NULL, text TEXT NOT NULL);
        PRAGMA user_version = 1;
      `)
      })()
    if (version < 2) {
      const stored = this.db.prepare('SELECT 1 FROM actions_log WHERE image IS NOT NULL LIMIT 1').get()
      this.db.transaction(() => {
        const preferences = this.get<Partial<Settings>>('preferences', {})
        if (preferences.askScreenshot !== undefined)
          this.set('preferences', { ...preferences, askScreenshot: false })
        this.db.exec(
          'UPDATE actions_log SET image = NULL WHERE image IS NOT NULL; PRAGMA user_version = 2;',
        )
      })()
      if (stored)
        this.db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE);')
    }
  }

  get<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT data FROM settings WHERE key = ?').get(key) as
      { data: string } | undefined
    return row ? (JSON.parse(row.data) as T) : fallback
  }

  set(key: string, value: unknown) {
    this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(key, JSON.stringify(value))
  }

  get settings(): Settings {
    return settingsSchema.parse({
      ...this.defaults,
      ...this.get<Partial<Settings>>('preferences', {}),
      memory: this.localMemory,
    })
  }

  updateSettings(update: Partial<Settings>) {
    const { memory: _memory, ...preferences } = { ...this.settings, ...update }
    void _memory
    this.set('preferences', preferences)
  }

  async privateNote(key: string) {
    const value = this.get('private:' + key, '')
    if (!value) return undefined
    if (!(await this.privateStorageAvailable())) return undefined
    try {
      const decrypted = await safeStorage.decryptStringAsync(Buffer.from(value, 'base64'))
      if (decrypted.shouldReEncrypt) await this.savePrivateNote(key, decrypted.result)
      return decrypted.result
    } catch {
      return undefined
    }
  }

  async savePrivateNote(key: string, value: string) {
    if (!(await this.privateStorageAvailable())) return false
    try {
      this.set('private:' + key, (await safeStorage.encryptStringAsync(value)).toString('base64'))
      return true
    } catch {
      return false
    }
  }

  private async privateStorageAvailable() {
    return (
      (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text') &&
      (await safeStorage.isAsyncEncryptionAvailable().catch(() => false))
    )
  }

  async loadLocalMemory() {
    const legacy = this.get<Partial<Settings>>('preferences', {}).memory
    this.localMemory = (await this.privateNote('preferences')) ?? ''
    if (
      legacy !== undefined &&
      (!legacy || this.localMemory || (await this.savePrivateNote('preferences', legacy)))
    ) {
      this.localMemory ||= legacy
      this.updateSettings({})
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
    }
  }

  async setLocalMemory(text: string) {
    if (!(await this.savePrivateNote('preferences', text)))
      throw new Error(
        'Encrypted memory is unavailable. Unlock this computer’s secure storage and try again.',
      )
    this.localMemory = text
  }

  clearScreenMemory() {
    this.db.prepare("DELETE FROM settings WHERE key LIKE 'private:screen/%'").run()
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  }

  get scratch() {
    return this.get('scratch', join(app.getPath('documents'), 'FreeFall', 'workspace'))
  }

  get allowedFolders() {
    return this.get<string[]>('folders', [])
  }

  private keychainAvailable() {
    return (
      safeStorage.isEncryptionAvailable() &&
      (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
    )
  }

  chromeCode() {
    const stored = this.get('chrome-code', '')
    if (!stored || !this.keychainAvailable()) return undefined
    try {
      return safeStorage.decryptString(Buffer.from(stored, 'base64'))
    } catch {
      return undefined
    }
  }

  setChromeCode(code: string) {
    if (!this.keychainAvailable()) throw new Error('Unlock encrypted storage before pairing Chrome.')
    this.set('chrome-code', safeStorage.encryptString(code).toString('base64'))
  }

  key(provider: Provider) {
    const stored = this.get<string | undefined>('key:' + provider, undefined)
    if (!stored || !this.keychainAvailable()) return this.development[names[provider]]?.trim()
    try {
      return safeStorage.decryptString(Buffer.from(stored, 'base64'))
    } catch {
      return this.development[names[provider]]?.trim()
    }
  }

  masked(provider: Provider) {
    const key = this.key(provider)
    return key ? '••••' + key.slice(-4) : undefined
  }

  saveKey(provider: Provider, key: string) {
    if (!safeKey.test(key)) throw new Error('Enter a valid API key.')
    if (!this.keychainAvailable())
      throw new Error('The operating system could not unlock encrypted key storage.')
    this.set('key:' + provider, safeStorage.encryptString(key).toString('base64'))
  }

  importKeys(raw: Buffer) {
    const env = parse(raw)
    const entries = (['gemini', 'openrouter'] as const).flatMap((provider) => {
      const key = env[names[provider]]?.trim()
      return key ? [{ provider, key }] : []
    })
    if (!entries.length) throw new Error('The file has no Gemini or OpenRouter key.')
    this.db.transaction(() => {
      for (const { provider, key } of entries) this.saveKey(provider, key)
      const settings = settingsSchema.partial().parse(
        Object.fromEntries(
          [
            ['geminiModel', env.GEMINI_MODEL],
            ['geminiFallback', env.GEMINI_FALLBACK_MODEL],
            ['openrouterModel', env.OPENROUTER_MODEL],
            ['openrouterFallback', env.OPENROUTER_FALLBACK_MODEL],
          ].filter(([, model]) => Boolean(model)),
        ),
      )
      this.updateSettings(settings)
    })()
  }

  clean(input: string) {
    let result = input
    for (const provider of ['gemini', 'openrouter'] as const) {
      const key = this.key(provider)
      if (key) result = result.replaceAll(key, '[redacted]')
    }
    return result
      .replace(/\bff-link-[A-Za-z0-9_-]{43}/g, '[redacted Chrome code]')
      .replace(/(?:AIza[\w-]{20,}|sk-or-v1-[\w-]{16,})/g, '[redacted key]')
      .replace(
        /\b(password|api[_ -]?key|access[_ -]?token|otp|passcode)(\s*[:=]\s*)([^\s,;]+)(?=\s|$)/gi,
        '$1$2[redacted]',
      )
      .replace(/\b(?:\d[ -]?){13,19}\b/g, '[redacted number]')
  }

  start(text: string): Conversation {
    const record: Conversation = {
      id: randomUUID(),
      text: this.clean(text),
      started: Date.now(),
      status: 'running',
      actions: [],
    }
    this.db.transaction(() => {
      this.db
        .prepare('INSERT INTO conversations VALUES (?, ?, ?)')
        .run(record.id, record.started, record.status)
      this.db.prepare('INSERT INTO messages VALUES (?, ?, ?)').run(record.id, 'user', record.text)
    })()
    return record
  }

  finish(id: string, status: Conversation['status'], answer?: string) {
    this.db.transaction(() => {
      this.db.prepare('UPDATE conversations SET status = ? WHERE id = ?').run(status, id)
      if (answer)
        this.db
          .prepare('INSERT OR REPLACE INTO messages VALUES (?, ?, ?)')
          .run(id, 'assistant', this.clean(answer))
    })()
  }

  action(id: string, action: Omit<Activity, 'id' | 'at'>): Activity {
    const at = Date.now()
    const summary = this.clean(action.summary).slice(0, 500)
    const result = action.result ? this.clean(action.result).slice(0, 1000) : undefined
    const row = this.db
      .prepare(
        'INSERT INTO actions_log (conversation, at, tool, summary, result, provider, model) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(id, at, action.tool, summary, result ?? null, action.provider ?? null, action.model ?? null)
    return { ...action, summary, result, id: Number(row.lastInsertRowid), at }
  }

  updateAction(id: number, result: string) {
    const cleaned = this.clean(result).slice(0, 1000)
    this.db.prepare('UPDATE actions_log SET result = ? WHERE id = ?').run(cleaned, id)
    return cleaned
  }

  history(): Conversation[] {
    const conversations = this.db
      .prepare(
        `
      SELECT c.*, u.text, a.text AS answer FROM conversations c
      JOIN messages u ON c.id = u.conversation AND u.role = 'user'
      LEFT JOIN messages a ON c.id = a.conversation AND a.role = 'assistant'
      WHERE c.status != 'running' ORDER BY c.started DESC LIMIT 30
    `,
      )
      .all() as Omit<Conversation, 'actions'>[]
    const actions = this.db.prepare(
      'SELECT id, at, tool, summary, result, provider, model FROM actions_log WHERE conversation = ? ORDER BY id DESC LIMIT 120',
    )
    return conversations.map((record) => ({
      ...record,
      actions: (actions.all(record.id) as Activity[]).reverse(),
    }))
  }

  clearHistory() {
    this.db.exec('DELETE FROM conversations; PRAGMA wal_checkpoint(TRUNCATE);')
    rmSync(join(this.root, 'logs', 'activity.json'), { force: true })
  }

  openLogs() {
    const folder = join(this.root, 'logs')
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const rows = this.db
      .prepare(
        'SELECT at, tool, summary, result, provider, model FROM actions_log ORDER BY id DESC LIMIT 1000',
      )
      .all()
    writeFileSync(join(folder, 'activity.json'), JSON.stringify(rows, null, 2), { mode: 0o600 })
    return folder
  }

  routines() {
    return this.db
      .prepare('SELECT id, name, text FROM routines ORDER BY name COLLATE NOCASE')
      .all() as Routine[]
  }

  saveRoutine(name: string, text: string) {
    this.db
      .prepare('INSERT INTO routines VALUES (?, ?, ?)')
      .run(randomUUID(), this.clean(name), this.clean(text))
  }

  deleteRoutine(id: string) {
    this.db.prepare('DELETE FROM routines WHERE id = ?').run(id)
  }

  count(provider: Provider, day: number, increment = false) {
    if (increment)
      this.db
        .prepare(
          'INSERT INTO usage VALUES (?, ?, 1) ON CONFLICT(day, provider) DO UPDATE SET count = count + 1',
        )
        .run(day, provider)
    const row = this.db
      .prepare('SELECT count FROM usage WHERE day = ? AND provider = ?')
      .get(day, provider) as { count: number } | undefined
    return row?.count ?? 0
  }
}
