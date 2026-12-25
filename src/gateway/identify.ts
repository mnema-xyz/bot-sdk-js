// The IDENTIFY frame, built from the bot's options. connect() builds it once
// before it dials: what cannot be sent, or what the server could not decode
// (it closes with 4002, and every new connection would send the same again),
// ends connect() and not connection after connection.
import type { PresenceData } from '../types/gateway.ts'
import { GatewayOp } from '../constants.ts'
import { asJson, described, isRecord } from '../util.ts'
import { VERSION } from '../version.ts'
import { encodeFrame } from './outbox.ts'
import { presenceFrame } from './presence.ts'
import { assertHeaders, upgradeHeaders, type WebSocketFactory } from './socket.ts'

export interface IdentifyOptions {
  intents: number | readonly number[]
  properties?: Record<string, string>
}

/**
 * The sum of the intents; a list is anything with reduce(), a typed array too.
 * Which bits exist and are allowed is the server's to say (4013, 4014).
 */
function intentBits(i: number | readonly number[]): number {
  let bits: unknown
  try {
    bits = typeof i === 'number' ? i : i.reduce((a, b) => a | b, 0)
  } catch {
    // no list, or a bigint in it
  }
  if (typeof bits !== 'number' || !Number.isSafeInteger(bits)) {
    throw new TypeError(`intents must be the sum of the Intents bits or a list of them (0 when the bot only answers interactions), got ${described(i)}`)
  }
  return bits
}

export function identifyFrame(o: IdentifyOptions, token: string, presence: PresenceData | undefined): { op: number; d: Record<string, unknown> } {
  const properties = o.properties ?? { os: process.platform, browser: `mnema-talk-sdk/${VERSION}`, device: 'mnema-talk-sdk' }
  const sent = asJson(properties)
  if (sent !== undefined && !isRecord(sent)) throw new TypeError(`properties must be an object, got ${described(properties)}`)
  const d: Record<string, unknown> = { token, intents: intentBits(o.intents), properties }
  if (presence) d.presence = presenceFrame(presence)
  return { op: GatewayOp.Identify, d }
}

/** Throws for options no connection can be made with. */
export function assertUsable(o: IdentifyOptions & { webSocketFactory?: WebSocketFactory }, token: string, presence: PresenceData | undefined): void {
  if (!o.webSocketFactory) assertHeaders(upgradeHeaders(token))
  encodeFrame(identifyFrame(o, token, presence))
}
