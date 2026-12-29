import {
  createServer,
  request as forward,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import { isIP, connect, type Socket } from 'node:net'
import { lookup } from 'node:dns/promises'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { publicAddress, webUrl } from './urlPolicy'

async function resolveTarget(input: string) {
  const url = webUrl(input)
  const name = url.hostname.replace(/^\[|\]$/g, '')
  const results = isIP(name)
    ? [{ address: name, family: isIP(name) }]
    : await lookup(name, { all: true })
  if (!results.length || results.some(({ address }) => !publicAddress(address))) {
    throw new Error('The destination resolves to a private address.')
  }
  return { url, address: results.find(({ family }) => family === 4)?.address ?? results[0].address }
}

function withoutProxyHeaders(headers: IncomingHttpHeaders) {
  const copy = { ...headers }
  for (const header of [
    'proxy-authorization',
    'proxy-connection',
    'connection',
    'keep-alive',
    'te',
    'upgrade',
  ])
    delete copy[header]
  return copy
}

export async function startBrowserProxy() {
  const username = 'freefall'
  const password = randomBytes(24).toString('base64url')
  const expected = Buffer.from('Basic ' + Buffer.from(username + ':' + password).toString('base64'))
  const authenticated = (request: IncomingMessage) => {
    const received = Buffer.from(request.headers['proxy-authorization'] ?? '')
    return received.length === expected.length && timingSafeEqual(received, expected)
  }
  const challenge = { 'Proxy-Authenticate': 'Basic realm="FreeFall"' }
  const sockets = new Set<Socket>()
  const server = createServer({ maxHeaderSize: 16384 })
  const http = async (request: IncomingMessage, response: ServerResponse) => {
    if (!authenticated(request)) {
      response.writeHead(407, challenge).end()
      return
    }
    const { url, address } = await resolveTarget(request.url ?? '')
    if (url.protocol !== 'http:') {
      response.writeHead(403).end()
      return
    }
    const upstream = forward(
      {
        hostname: address,
        port: url.port || '80',
        method: request.method,
        path: url.pathname + url.search,
        headers: { ...withoutProxyHeaders(request.headers), host: url.host },
        timeout: 30000,
      },
      (reply) => {
        response.writeHead(reply.statusCode ?? 502, withoutProxyHeaders(reply.headers))
        reply.pipe(response)
      },
    )
    upstream.on('timeout', () => upstream.destroy())
    upstream.on('error', () => {
      if (!response.headersSent) response.writeHead(502)
      response.end()
    })
    response.on('close', () => upstream.destroy())
    request.pipe(upstream)
  }
  const tunnel = async (request: IncomingMessage, client: Socket, head: Buffer) => {
    if (!authenticated(request)) {
      client.end(
        'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: ' +
          challenge['Proxy-Authenticate'] +
          '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
      )
      return
    }
    if (!request.url || !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\]):\d{1,5}$/i.test(request.url)) {
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n')
      return
    }
    const { url, address } = await resolveTarget('https://' + request.url)
    const upstream = connect({ host: address, port: Number(url.port || 443) })
    upstream.setTimeout(60000, () => upstream.destroy())
    client.on('close', () => upstream.destroy())
    upstream.on('error', () => client.destroy())
    upstream.on('close', () => client.destroy())
    upstream.once('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) upstream.write(head)
      upstream.pipe(client)
      client.pipe(upstream)
    })
  }
  server.on('request', (request, response) => {
    void http(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(403)
      response.end()
    })
  })
  server.on('connect', (request, socket, head) => {
    void tunnel(request, socket as Socket, head).catch(() =>
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'),
    )
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('error', () => socket.destroy())
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject)
      resolve()
    })
  })
  const address = server.address()
  if (!address || typeof address === 'string')
    throw new Error('The agent browser could not start its network guard.')
  return {
    options: { server: 'http://127.0.0.1:' + address.port, username, password, bypass: '<-loopback>' },
    close() {
      for (const socket of sockets) socket.destroy()
      server.close()
    },
  }
}
