// The WebSocket the gateway talks through. Node 24's global WebSocket accepts
// `{ headers }`, which carries the Authorization header of the upgrade.
//
// Frame size cap (audit L24): the 4 MiB cap (MAX_FRAME_CHARS) is enforced by the
// gateway AFTER a frame is received and decoded, not at the socket layer. Node's
// global WebSocket is undici's, whose constructor accepts only `headers`,
// `protocols` and `dispatcher`; it has no maxPayload option and the receiver
// buffers a whole message before it fires `message`. The cap therefore bounds
// parsing and processing, not the memory spent receiving one frame. A bot that
// needs a socket-level cap supplies a `WebSocketFactory` backed by a library
// that has one (for example `ws` with `maxPayload`).

import { assertSecureUrl } from '../util.ts'

export interface SocketCloseEvent {
  code: number
  reason: string
}

/** What the gateway needs of a WebSocket (the standard WebSocket fits). */
export interface WebSocketLike {
  readonly readyState: number
  send(data: string): void
  close(code?: number, reason?: string): void
  addEventListener(type: 'open', listener: () => void): void
  addEventListener(type: 'message', listener: (ev: { data: unknown }) => void): void
  addEventListener(type: 'close', listener: (ev: SocketCloseEvent) => void): void
  addEventListener(type: 'error', listener: (ev: unknown) => void): void
}

export type WebSocketFactory = (url: string, headers: Record<string, string>) => WebSocketLike

/**
 * Refuses an address the bot must not or cannot dial: plain text to another
 * host, or (a custom factory may take others) one that is no ws/wss URL.
 */
export function assertGatewayUrl(url: string, o: { allowInsecure?: boolean; webSocketFactory?: WebSocketFactory }): void {
  assertSecureUrl(url, o.allowInsecure)
  if (o.webSocketFactory) return
  const protocol = URL.canParse(url) ? new URL(url).protocol : ''
  if (protocol !== 'ws:' && protocol !== 'wss:') throw new TypeError(`the gateway address must be a ws:// or wss:// URL, got "${String(url)}"`)
}

export const defaultWebSocketFactory: WebSocketFactory = (url, headers) => {
  const parsed = new URL(url)
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    throw new Error(`invalid websocket protocol: ${parsed.protocol}`)
  }
  const Ctor = globalThis.WebSocket as unknown as new (url: string, init: { headers: Record<string, string> }) => WebSocketLike
  if (typeof Ctor !== 'function') throw new Error('no global WebSocket: Node 24 or newer is required')
  return new Ctor(parsed.href, { headers })
}

/** The text of a message event. */
export function frameText(data: unknown): string {
  if (typeof data === 'string') return data
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data)
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data)
  return String(data)
}
