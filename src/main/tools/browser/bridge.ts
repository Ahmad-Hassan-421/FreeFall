import { randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import { z } from 'zod'

const hello = z
  .object({
    type: z.literal('hello'),
    code: z.string().min(1).max(64),
    openTab: z.literal(true).optional(),
  })
  .strict()
const reply = z.discriminatedUnion('ok', [
  z.object({ id: z.uuid(), ok: z.literal(true), value: z.unknown() }).strict(),
  z.object({ id: z.uuid(), ok: z.literal(false), error: z.string().max(300) }).strict(),
])

export type BrowserRequest =
  | { action: 'tab' | 'focus' }
  | { action: 'open-tab'; target: string }
  | { action: 'navigate'; url: string; target: string }
  | { action: 'back'; url: string }
  | { action: 'read'; url: string; offset: number }
  | { action: 'scroll'; url: string; direction: 'up' | 'down' }
  | {
      action: 'inspect' | 'click' | 'fill' | 'select'
      url: string
      marker: string
      ref: number
      value?: string
      fingerprint?: string
      deadline?: number
    }

export class ChromeBridge {
  private server?: Server
  private socket?: WebSocket
  private listener?: WebSocketServer
  private starting?: Promise<void>
  private closed = false
  private openTab = false
  private readonly pending = new Map<string, (result: unknown, error?: Error) => void>()

  constructor(
    private readonly code: () => string | undefined,
    private readonly changed: () => void,
    private readonly port = 17831,
  ) {}

  get state() {
    return this.socket?.readyState === WebSocket.OPEN
      ? 'connected'
      : this.server?.listening
        ? 'waiting'
        : 'inactive'
  }

  get address() {
    const address = this.server?.address()
    return typeof address === 'object' ? address?.port : undefined
  }

  get canOpenTab() {
    return this.state === 'connected' && this.openTab
  }

  async start() {
    if (this.closed) throw new Error('The Chrome link is shutting down.')
    if (this.server?.listening) return
    if (this.starting) return this.starting
    const server = createServer((_request, response) => response.writeHead(404).end())
    const listener = new WebSocketServer({
      noServer: true,
      maxPayload: 128_000,
      perMessageDeflate: false,
    })
    server.on('upgrade', (request, socket, head) => {
      if (
        request.url !== '/freefall' ||
        !/^chrome-extension:\/\/[a-p]{32}$/.test(request.headers.origin ?? '')
      ) {
        socket.destroy()
        return
      }
      listener.handleUpgrade(request, socket, head, (peer) => this.connect(peer))
    })
    this.starting = new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.port, '127.0.0.1', () => {
        server.off('error', reject)
        if (this.closed) {
          listener.close()
          server.close()
          reject(new Error('The Chrome link is shutting down.'))
          return
        }
        server.on('error', () => this.close())
        this.server = server
        this.listener = listener
        this.changed()
        resolve()
      })
    }).finally(() => {
      this.starting = undefined
    })
    return this.starting
  }

  private connect(peer: WebSocket) {
    const timer = setTimeout(() => peer.terminate(), 4000)
    let allowed = false
    peer.on('error', () => peer.terminate())
    peer.on('close', () => {
      clearTimeout(timer)
      if (this.socket === peer) {
        this.socket = undefined
        for (const finish of this.pending.values()) finish(undefined, new Error('Chrome disconnected.'))
        this.changed()
      }
    })
    peer.on('message', (bytes, binary) => {
      if (binary) {
        peer.terminate()
        return
      }
      let value: unknown
      try {
        value = JSON.parse(bytes.toString())
      } catch {
        peer.terminate()
        return
      }
      if (!allowed) {
        const requested = hello.safeParse(value)
        const secret = Buffer.from(this.code() ?? '')
        const supplied = Buffer.from(requested.success ? requested.data.code : '')
        if (!secret.length || secret.length !== supplied.length || !timingSafeEqual(secret, supplied)) {
          peer.close(1008, 'Pairing code does not match.')
          return
        }
        clearTimeout(timer)
        this.disconnect()
        this.socket = peer
        this.openTab = requested.success && requested.data.openTab === true
        allowed = true
        peer.send(JSON.stringify({ type: 'connected' }))
        this.changed()
        return
      }
      if (this.socket !== peer) return
      const response = reply.safeParse(value)
      if (!response.success) return
      const result = response.data
      this.pending.get(result.id)?.(
        result.ok ? result.value : undefined,
        result.ok ? undefined : new Error(result.error),
      )
    })
  }

  request(data: BrowserRequest, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted()
    const peer = this.socket
    if (!peer || peer.readyState !== WebSocket.OPEN)
      throw new Error('Connect the FreeFall extension from the Chrome tab you want to use.')
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const finish = (value: unknown, error?: Error) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        this.pending.delete(id)
        if (error) reject(error)
        else resolve(value)
      }
      const abort = () => {
        if (peer.readyState === WebSocket.OPEN) peer.send(JSON.stringify({ abort: id }))
        finish(undefined, signal.reason)
      }
      const timer = setTimeout(
        () => finish(undefined, new Error('The connected Chrome tab did not respond.')),
        7000,
      )
      this.pending.set(id, finish)
      signal.addEventListener('abort', abort, { once: true })
      peer.send(JSON.stringify({ id, data }), (error) => {
        if (error) finish(undefined, error)
      })
    })
  }

  disconnect() {
    const peer = this.socket
    this.socket = undefined
    if (!peer) return
    peer.close(1000, 'FreeFall disconnected.')
    for (const finish of this.pending.values()) finish(undefined, new Error('Chrome disconnected.'))
    this.changed()
  }

  close() {
    this.closed = true
    this.disconnect()
    for (const peer of this.listener?.clients ?? []) peer.terminate()
    this.listener?.close()
    this.server?.close()
    this.listener = undefined
    this.server = undefined
  }
}
