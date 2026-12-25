/** Drops undefined fields so the JSON carries only what was set. */
export function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T
}

/**
 * The URL without trailing slashes. A loop, not a regular expression: a
 * pattern anchored at the end with a repeated slash backtracks over every run
 * of slashes that is not at the end, quadratic on input such as many slashes
 * followed by another character.
 */
export function trimSlash(url: string): string {
  let end = url.length
  while (end > 0 && url.charCodeAt(end - 1) === 0x2f) end--
  return url.slice(0, end)
}

/** The longest timer; setTimeout and AbortSignal.timeout fire at once for anything above it. */
export const MAX_TIMER_MS = 2 ** 31 - 1

/**
 * A time option, or its default when no timer can use the value (absent, NaN,
 * below 1, above MAX_TIMER_MS): a timer would fire at once. Plain JavaScript
 * may pass the text of an environment variable, so it becomes a number first.
 */
export function timerMs(option: number | undefined, fallback: number): number {
  const ms = Number(option)
  return ms >= 1 && ms <= MAX_TIMER_MS ? ms : fallback
}

/** A promise that resolves after ms (at most 2^31-1); the timer is cleared when signal aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, Math.min(Math.max(0, ms), MAX_TIMER_MS))
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export interface Logger {
  debug?(message: string, ...args: unknown[]): void
  info?(message: string, ...args: unknown[]): void
  warn?(message: string, ...args: unknown[]): void
  error?(message: string, ...args: unknown[]): void
}

/** Whether v is a plain JSON object (not null, not an array). */
export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * The bot token as text, without white space around it (a token file ends with
 * a line break, and may be read as a Buffer). REST calls worked with it, since
 * headers are trimmed, but IDENTIFY was refused.
 */
export function botToken(token: string): string {
  return token === undefined || token === null ? token : String(token).trim()
}

/** text without the bot token of a quoted Authorization header, as it is or as JSON writes it. */
export function redactToken(text: string, token: string): string {
  const escaped = JSON.stringify(`Bot ${token}`).slice(1, -1)
  return text.replaceAll(`Bot ${token}`, 'Bot :token').replaceAll(escaped, 'Bot :token')
}

/** What the server gets for v: its JSON, read again (undefined when JSON leaves it out). */
export function asJson(v: unknown): unknown {
  return (JSON.parse(JSON.stringify({ v })) as { v?: unknown }).v
}

/** A refused value for an error message: a number as it is, else only the type, since a secret may be in the wrong place. */
export function described(v: unknown): string {
  if (typeof v === 'number') return String(v)
  return v === null ? 'null' : typeof v
}

/** True for localhost, 127.x and ::1: the hosts where a plain-text connection stays on the machine. */
export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^127(\.\d{1,3}){3}$/.test(h)
}

/**
 * Refuses http:// and ws:// for a host that is not loopback, since the bot
 * token would cross the network in clear text. `allowInsecure` opts out.
 */
export function assertSecureUrl(url: string, allowInsecure = false): void {
  if (allowInsecure) return
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return
  }
  if ((parsed.protocol === 'http:' || parsed.protocol === 'ws:') && !isLoopbackHost(parsed.hostname)) {
    throw new TypeError(`refusing the plain-text URL ${parsed.protocol}//${parsed.host}: use https/wss, or set allowInsecure: true`)
  }
}
