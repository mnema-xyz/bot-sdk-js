// The `d` of PRESENCE_UPDATE (op 3), checked early: the
// gateway closes with 4002 on a bad status, activity type or text.
import { ValidationError } from '../builders/validate.ts'
import type { PresenceData } from '../types/gateway.ts'
import { asJson, described } from '../util.ts'

// The server takes offline as invisible.
const STATUSES = new Set(['online', 'idle', 'dnd', 'invisible', 'offline'])
const ACTIVITY_TYPES = new Set([0, 2, 3, 4, 5])

export interface PresenceFrame {
  since: null
  afk: false
  status: string
  activities: { name?: string; type: number; state?: string }[]
}

// The server shows 64 characters of an activity and drops the rest. Without a
// cut here a long text fits into op 3 but not into the larger IDENTIFY of a
// later connection, and the bot would never come back.
const MAX_TEXT = 256

function activityText(what: string, given: unknown): string | undefined {
  const text = typeof given === 'bigint' ? String(given) : asJson(given)
  if (text === undefined || text === null) return undefined
  if (typeof text === 'object') throw new ValidationError(`activity ${what} must be a text, got ${described(given)}`)
  const t = String(text) // a number, too: the server could not decode it
  // The server joins white space before it cuts.
  return t.length > MAX_TEXT ? [...t.replace(/\s+/g, ' ')].slice(0, MAX_TEXT).join('') : t
}

export function presenceFrame(p: PresenceData): PresenceFrame {
  if (!STATUSES.has(p?.status)) {
    throw new ValidationError(`presence status must be online, idle, dnd, invisible or offline, got "${String(p?.status)}"`)
  }
  const activities: PresenceFrame['activities'] = []
  if (p.activity) {
    if (!ACTIVITY_TYPES.has(p.activity.type)) {
      throw new ValidationError('activity type must be 0 playing, 2 listening, 3 watching, 4 custom or 5 competing')
    }
    const name = activityText('name', p.activity.name)
    const state = activityText('state', p.activity.state)
    activities.push({ ...(name !== undefined && { name }), type: p.activity.type, ...(state !== undefined && { state }) })
  }
  return { since: null, afk: false, status: p.status, activities }
}
