// The IDENTIFY frame, built from the bot's options. The gateway builds it once
// in its constructor too: what cannot be sent, or what the server could not
// decode (it closes with 4002, and every new connection would send the same
// again), fails there and not on connection after connection.
import type { PresenceData } from '../types/gateway.ts'
import { GatewayOp } from '../constants.ts'
import { isRecord } from '../util.ts'
import { VERSION } from '../version.ts'
import { presenceFrame } from './presence.ts'

export interface IdentifyOptions {
  token: string
  intents: number | readonly number[]
  properties?: Record<string, string>
}

/** The sum of the intents. Which bits exist and are allowed is the server's to say (4013, 4014). */
function intentBits(i: number | readonly number[]): number {
  const list: readonly unknown[] | undefined = Array.isArray(i) ? i : undefined
  const bits = list?.every((b) => typeof b !== 'bigint') ? (list as number[]).reduce((a, b) => a | b, 0) : i
  if (typeof bits !== 'number' || !Number.isSafeInteger(bits)) {
    throw new TypeError(`intents must be the sum of the Intents bits or a list of them (0 when the bot only answers interactions), got ${String(i)} (${typeof i})`)
  }
  return bits
}

export function identifyFrame(o: IdentifyOptions, presence: PresenceData | undefined): { op: number; d: Record<string, unknown> } {
  if (o.properties !== undefined && !isRecord(o.properties)) throw new TypeError('properties must be an object')
  const d: Record<string, unknown> = {
    token: o.token,
    intents: intentBits(o.intents),
    properties: o.properties ?? { os: process.platform, browser: `mnema-talk-sdk/${VERSION}`, device: 'mnema-talk-sdk' },
  }
  if (presence) d.presence = presenceFrame(presence)
  return { op: GatewayOp.Identify, d }
}
