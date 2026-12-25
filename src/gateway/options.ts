// The options of a Gateway.
import type { PresenceData } from '../types/gateway.ts'
import type { Logger } from '../util.ts'
import type { BackoffOptions } from './policy.ts'
import type { WebSocketFactory } from './socket.ts'

export interface GatewayOptions {
  token: string
  /** The sum of the intent bits, or a list of them. */
  intents: number | readonly number[]
  /** The gateway address, or a function that finds it (for example through GET /gateway). */
  url: string | (() => Promise<string>)
  /** The status to start with, sent in IDENTIFY. */
  presence?: PresenceData
  /** IDENTIFY's `properties`. */
  properties?: Record<string, string>
  logger?: Logger
  /** Allow ws:// for a host that is not loopback (the token then travels in clear text). Default false. */
  allowInsecure?: boolean
  webSocketFactory?: WebSocketFactory
  reconnect?: BackoffOptions
  /** How long after a drop a RESUME is tried, 0 for never; the server keeps sessions 2 minutes. Default 110000 ms. */
  resumeWindowMs?: number // NaN: the default
  /** How long a connection may take to deliver HELLO after it was started (upgrade included). Default 30000 ms, as in the Go SDK. */
  helloTimeoutMs?: number // 0, NaN or out of range: the default
  /** Randomness of jitter and backoff (tests make it fixed). */
  random?: () => number
}
