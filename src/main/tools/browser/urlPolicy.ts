import { lookup } from 'node:dns/promises'
import ipaddr from 'ipaddr.js'

export function sensitiveWebAction(input: string) {
  const url = new URL(input)
  const path = url.pathname.replace(/%[a-f\d]{2}/gi, (part) =>
    String.fromCharCode(parseInt(part.slice(1), 16)),
  )
  const action =
    /(?:^|[\W_])(?:delete|remove|purchase|checkout|transfer|unsubscribe|logout|revoke|confirm|authorize|action|token)(?:[\W_]|$)/i
  return action.test(path) || [...url.searchParams.keys()].some((key) => action.test(key))
}

export function publicAddress(address: string) {
  if (!ipaddr.isValid(address)) return false
  return ipaddr.process(address).range() === 'unicast'
}

export function webUrl(input: string, allowBlank = false): URL {
  if (allowBlank && input === 'about:blank') return new URL(input)
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new Error('Enter a complete public HTTP or HTTPS URL.')
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('FreeFall only opens public HTTP or HTTPS URLs without embedded credentials.')
  }
  const host = url.hostname
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^\[|\]$/g, '')
  const named = /(?:^|\.)(?:localhost|local|internal|lan|home|test|invalid|onion|alt)$/.test(host)
  if (!host || named || (ipaddr.isValid(host) ? !publicAddress(host) : !host.includes('.'))) {
    throw new Error('Private, reserved, and local addresses are blocked.')
  }
  return url
}

export async function verifyWebUrl(input: string, allowBlank = false, resolve = lookup) {
  const url = webUrl(input, allowBlank)
  if (url.protocol === 'about:') return url
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (ipaddr.isValid(host)) return url
  const addresses = await resolve(host, { all: true, verbatim: true })
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address)))
    throw new Error('The website resolves to a private or reserved address.')
  return url
}
