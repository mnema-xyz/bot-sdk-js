// The events a Gateway emits and the pending first connect().
import type { Ready } from '../types/gateway.ts'

export interface GatewayCloseInfo {
  code: number
  reason: string
  /** Whether the gateway connects again by itself. */
  reconnect: boolean
}

export type GatewayEvents = {
  ready: [ready: Ready]
  resumed: []
  dispatch: [name: string, data: unknown, seq: number]
  close: [info: GatewayCloseInfo]
  error: [error: Error]
  debug: [message: string]
}

export interface Pending {
  promise: Promise<Ready>
  resolve: (r: Ready) => void
  reject: (e: Error) => void
  settled: boolean
}
