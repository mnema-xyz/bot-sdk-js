// The request path of the REST client: buckets, retries after 429, timeouts
// and the mapping of error answers to RestError.
import { API_BASE_PATH } from '../constants.ts'
import { assertSecureUrl, botToken, described, MAX_TIMER_MS, sleep, timerMs, trimSlash, type Logger } from '../util.ts'
import { VERSION } from '../version.ts'
import { MaxBytesExceededError, NotFoundError, requestFailure, RestError } from './error.ts'
import { readBody } from './body.ts'
import { Bucket, WindowLimiter, bucketKey, isMessagePost, redactPath, retryAfterSeconds } from './limits.ts'

export interface RestOptions {
  /** The server, for example https://talk.example.org (a trailing slash is fine). */
  baseUrl: string
  /** The bot token (mnb_...). */
  token: string
  /** Per attempt, default 15000 ms; a request that sends files gets 1 s more per 128 KB of them. 0, NaN or out of range: the default. */
  timeoutMs?: number
  /** Retries after a 429 (and after 502/503/504 on GET), default 3. */
  maxRetries?: number
  /**
   * Hold requests back before the server would refuse them (50 per second,
   * 5 messages per 5 seconds per channel). Default true; 429s are honoured
   * either way.
   */
  localRateLimits?: boolean
  /** Told about every 429 the server answered. */
  onRateLimit?: (info: RateLimitInfo) => void
  logger?: Logger
  /** A fetch implementation, default the global fetch. */
  fetch?: typeof fetch
  userAgent?: string
  /** Allow an http:// base URL for a host that is not loopback (the token then travels in clear text). Default false. */
  allowInsecure?: boolean
}

export interface RateLimitInfo {
  method: string
  /** The route, with an interaction or webhook token replaced by `:token`. */
  path: string
  bucket: string
  /** Seconds the server asked to wait. */
  retryAfter: number
  global: boolean
  /** The X-RateLimit-Scope header, when sent. */
  scope: string | undefined
  /** 1 for the first 429 of this request. */
  attempt: number
  /** Whether the request is sent again after the wait. */
  willRetry: boolean
}

export interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined>
  /** Sent as JSON. */
  body?: unknown
  /** Sent as multipart/form-data. */
  form?: FormData
  /** Cancels the request, also while it waits for a rate limit. */
  signal?: AbortSignal
  /**
   * The longest one attempt may take, the answer included. Default: the
   * client's timeoutMs plus 1 s per 128 KB of the files in `form`. 0, NaN or
   * out of range: the default.
   */
  timeoutMs?: number
}

export type UploadFileOptions = Pick<RequestOptions, 'signal' | 'timeoutMs'>

export interface DownloadOptions {
  /** The largest file taken, 0 or more. Left out or Infinity: no limit. */
  maxBytes?: number
  signal?: AbortSignal
  /** The wait for the headers, then the longest silence of the body. 0, NaN or out of range: the default, the client's timeoutMs. */
  timeoutMs?: number
}

export interface DownloadedAttachment {
  contentType: string
  size?: number
  filename?: string
  stream: ReadableStream<Uint8Array>
}

/**
 * maxBytes as a number. Plain JavaScript may pass the text of an environment
 * variable, or a bigint. NaN is refused: it compares as "not larger", which
 * would be no limit at all.
 */
function byteLimit(given: unknown): number | undefined {
  if (given === undefined) return undefined
  const numeric = typeof given === 'bigint' || (typeof given === 'string' && given.trim() !== '')
  const bytes = numeric ? Number(given) : given
  if (typeof bytes === 'number' && bytes >= 0) return bytes
  throw new TypeError(`maxBytes must be a number of at least 0, or the text of one (leave it out for no limit), got ${described(given)}`)
}

const RETRYABLE_GET = new Set([502, 503, 504])

// A file needs time to be sent: with timeoutMs alone a slow uplink could never
// deliver a large one. 128 KB a second is a little more than 1 Mbit/s.
const UPLOAD_BYTES_PER_S = 128 * 1024

/** The default limit of one attempt: timeoutMs, and the time the files of the form need. */
function attemptMs(timeoutMs: number, form: FormData | undefined): number {
  let bytes = 0
  form?.forEach((v) => (bytes += typeof v === 'string' ? 0 : v.size))
  return Math.min(timeoutMs + (bytes / UPLOAD_BYTES_PER_S) * 1000, MAX_TIMER_MS)
}

export class RestCore {
  readonly baseUrl: string
  readonly #token: string
  private readonly timeoutMs: number
  private readonly maxRetries: number
  private readonly local: boolean
  private readonly fetchImpl: typeof fetch
  private readonly userAgent: string
  private readonly onRateLimit: RestOptions['onRateLimit']
  private readonly logger: Logger | undefined
  private readonly buckets = new Map<string, Bucket>()
  private readonly globalLimit = new WindowLimiter(50, 1000)
  private globalPausedUntil = 0

  constructor(o: RestOptions) {
    if (!o.baseUrl) throw new TypeError('baseUrl is required')
    if (!o.token) throw new TypeError('token is required')
    assertSecureUrl(o.baseUrl, o.allowInsecure)
    this.baseUrl = trimSlash(o.baseUrl)
    this.#token = botToken(o.token)
    this.timeoutMs = timerMs(o.timeoutMs, 15_000)
    this.maxRetries = o.maxRetries ?? 3
    this.local = o.localRateLimits ?? true
    this.fetchImpl = o.fetch ?? globalThis.fetch.bind(globalThis)
    this.userAgent = o.userAgent ?? `mnema-talk-sdk/${VERSION}`
    this.onRateLimit = o.onRateLimit
    this.logger = o.logger
  }

  /** Sends a request to `${baseUrl}/api/bot/v1${path}` and answers the parsed body (undefined for 204). */
  async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const key = bucketKey(method, path)
    const bucket = this.bucket(key)
    const shown = redactPath(path)
    for (let attempt = 0; ; attempt++) {
      await this.acquire(bucket, opts.signal)
      const res = await this.send(method, path, opts)
      if (res.status === 429) {
        const body = await this.read(res, method, path, opts.signal)
        const wait = this.noteRateLimit(res, body, bucket, { method, path: shown, key, attempt, maxRetries: this.maxRetries })
        if (wait.willRetry) continue
        throw new RestError({ status: 429, method, path: shown, body, retryAfter: wait.retryAfter, global: wait.global })
      }
      if (method === 'GET' && (await this.waitOutOutage(res, attempt, opts.signal))) continue
      return this.parse(res, await this.read(res, method, path, opts.signal), method, shown) as T
    }
  }

  /** Streams a GET request, returning the raw response body as a ReadableStream without following redirects. */
  async download(path: string, opts: DownloadOptions = {}): Promise<DownloadedAttachment> {
    const maxBytes = byteLimit(opts.maxBytes)
    const method = 'GET'
    const key = bucketKey(method, path)
    const bucket = this.bucket(key)
    const shown = redactPath(path)
    const limitMs = timerMs(opts.timeoutMs, this.timeoutMs)
    for (let attempt = 0; ; attempt++) {
      await this.acquire(bucket, opts.signal)
      // The timeout bounds the wait for the response headers only: a large
      // attachment may stream for longer. The caller's signal and maxBytes
      // bound the body.
      const timeout = new AbortController()
      const timer = setTimeout(() => timeout.abort(new DOMException('The operation timed out.', 'TimeoutError')), limitMs)
      const signal = opts.signal ? AbortSignal.any([opts.signal, timeout.signal]) : timeout.signal
      const headers: Record<string, string> = {
        Authorization: `Bot ${this.#token}`,
        'User-Agent': this.userAgent,
      }
      this.logger?.debug?.(`rest ${method} ${shown}`)
      let res: Response
      try {
        res = await this.fetch(method, path, { method, headers, signal, redirect: 'manual' })
        if (res.status === 429) {
          const body = await this.read(res, method, path, opts.signal)
          const wait = this.noteRateLimit(res, body, bucket, { method, path: shown, key, attempt, maxRetries: this.maxRetries })
          if (wait.willRetry) continue
          throw new RestError({ status: 429, method, path: shown, body, retryAfter: wait.retryAfter, global: wait.global })
        }
        if (await this.waitOutOutage(res, attempt, opts.signal)) continue
        if (!res.ok) {
          this.parse(res, await this.read(res, method, path, opts.signal), method, shown)
        }
      } finally {
        // Headers (and an error body) are bounded; a good body streams on.
        clearTimeout(timer)
      }
      // The body may take as long as it needs while data keeps arriving; the
      // same limit now runs between chunks (it is armed only while a read waits).
      return processAttachmentStream(res, maxBytes, { ms: limitMs, abort: (r) => timeout.abort(r) })
    }
  }

  /** Waits before a GET that met a short outage is sent again; false when res is not one, or the last answer. */
  private async waitOutOutage(res: Response, attempt: number, signal?: AbortSignal): Promise<boolean> {
    if (!RETRYABLE_GET.has(res.status) || attempt >= this.maxRetries) return false
    await res.body?.cancel()
    await sleep(500 * 2 ** attempt, signal)
    return true
  }

  private bucket(key: string): Bucket {
    let b = this.buckets.get(key)
    if (!b) {
      b = new Bucket(isMessagePost(key) ? new WindowLimiter(5, 5000) : undefined)
      this.buckets.set(key, b)
    }
    return b
  }

  /** Waits until the global limit, the route's bucket and any 429 pause allow a request. */
  private async acquire(bucket: Bucket, signal?: AbortSignal): Promise<void> {
    for (;;) {
      const now = Date.now()
      let wait = Math.max(this.globalPausedUntil, bucket.pausedUntil) - now
      if (this.local) {
        wait = Math.max(wait, this.globalLimit.delay(now), bucket.limiter?.delay(now) ?? 0)
      }
      if (wait <= 0) {
        if (this.local) {
          this.globalLimit.take(now)
          bucket.limiter?.take(now)
        }
        return
      }
      await sleep(wait, signal)
    }
  }

  private async send(method: string, path: string, opts: RequestOptions): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bot ${this.#token}`,
      'User-Agent': this.userAgent,
      Accept: 'application/json',
    }
    let body: BodyInit | undefined
    if (opts.form) body = opts.form
    else if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(opts.body)
    }
    const limitMs = timerMs(opts.timeoutMs, attemptMs(this.timeoutMs, opts.form))
    const timeout = AbortSignal.timeout(Math.ceil(limitMs)) // it takes whole numbers only
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
    this.logger?.debug?.(`rest ${method} ${redactPath(path)}`)
    // The bot API answers without redirects; one becomes a RestError with its
    // status instead of being followed, so the token goes to baseUrl only.
    return this.fetch(method, path, { method, headers, body, signal, redirect: 'manual' }, opts.query)
  }

  private async fetch(method: string, path: string, init: RequestInit, query?: RequestOptions['query']): Promise<Response> {
    try {
      return await this.fetchImpl(this.url(path, query), init)
    } catch (err) {
      throw requestFailure(err, method, path, this.#token, init.signal)
    }
  }

  private async read(res: Response, method: string, path: string, signal?: AbortSignal): Promise<unknown> {
    try {
      return await readBody(res)
    } catch (err) {
      throw requestFailure(err, method, path, this.#token, signal)
    }
  }

  private url(path: string, query: RequestOptions['query']): string {
    const u = new URL(this.baseUrl + API_BASE_PATH + path)
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined) u.searchParams.set(k, String(v))
    }
    return u.toString()
  }

  private noteRateLimit(
    res: Response,
    body: unknown,
    bucket: Bucket,
    ctx: { method: string; path: string; key: string; attempt: number; maxRetries: number },
  ): { retryAfter: number; global: boolean; willRetry: boolean } {
    const b = (body ?? {}) as { retry_after?: unknown; global?: unknown }
    const retryAfter = retryAfterSeconds(b.retry_after, res.headers.get('retry-after'))
    const global = b.global === true || res.headers.get('x-ratelimit-global') === 'true'
    // A wait beyond the cap is not taken: the request fails with the 429 and
    // the bot decides, instead of every route stalling behind one answer.
    const withinCap = retryAfter <= MAX_RETRY_AFTER_S
    const willRetry = ctx.attempt < ctx.maxRetries && withinCap
    if (withinCap) {
      const until = Date.now() + Math.ceil(retryAfter * 1000) + Math.floor(Math.random() * RETRY_JITTER_MS)
      if (global) this.globalPausedUntil = Math.max(this.globalPausedUntil, until)
      else bucket.pausedUntil = Math.max(bucket.pausedUntil, until)
    }
    const info: RateLimitInfo = {
      method: ctx.method,
      path: ctx.path,
      bucket: ctx.key,
      retryAfter,
      global,
      scope: res.headers.get('x-ratelimit-scope') ?? undefined,
      attempt: ctx.attempt + 1,
      willRetry,
    }
    this.logger?.warn?.(`rate limited on ${ctx.method} ${ctx.path}: retry after ${retryAfter}s${global ? ' (global)' : ''}`)
    this.onRateLimit?.(info)
    return { retryAfter, global, willRetry }
  }

  /** The body of res, or the RestError of an error answer; path is already redacted. */
  private parse(res: Response, body: unknown, method: string, path: string): unknown {
    if (!res.ok) {
      if (res.status === 404) throw new NotFoundError({ status: 404, method, path, body })
      throw new RestError({ status: res.status, method, path, body })
    }
    return body
  }
}

function parseFilename(disposition: string | null): string | undefined {
  if (!disposition) return undefined
  const starMatch = /filename\*\s*=\s*UTF-8''([^;\s]+)/i.exec(disposition)
  if (starMatch?.[1]) {
    try {
      return decodeURIComponent(starMatch[1])
    } catch {
      return starMatch[1]
    }
  }
  const match = /filename\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(disposition)
  return match?.[1] ?? match?.[2] ?? undefined
}

function processAttachmentStream(res: Response, maxBytes?: number, idle?: { ms: number; abort: (reason: unknown) => void }): DownloadedAttachment {
  const contentType = res.headers.get('content-type') ?? 'application/octet-stream'
  const cl = res.headers.get('content-length')
  const size = cl !== null && !Number.isNaN(Number.parseInt(cl, 10)) ? Number.parseInt(cl, 10) : undefined
  const filename = parseFilename(res.headers.get('content-disposition'))

  if (maxBytes !== undefined && size !== undefined && size > maxBytes) {
    void res.body?.cancel()
    throw new MaxBytesExceededError(maxBytes, size)
  }

  const reader = (res.body ?? new Blob([]).stream()).getReader()
  let timer: ReturnType<typeof setTimeout> | undefined
  const disarm = () => {
    clearTimeout(timer)
    timer = undefined
  }
  // An inactivity limit: it runs while a read waits for the server, and ends the
  // download (the request is aborted, so the read rejects) when nothing arrives.
  const arm = () => {
    disarm()
    if (idle) timer = setTimeout(() => idle.abort(new DOMException('The operation timed out.', 'TimeoutError')), idle.ms)
  }

  let totalBytes = 0
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      arm()
      try {
        const { done, value } = await reader.read()
        disarm()
        if (done) return controller.close()
        totalBytes += value.byteLength
        if (maxBytes !== undefined && totalBytes > maxBytes) {
          void reader.cancel().catch(() => {})
          return controller.error(new MaxBytesExceededError(maxBytes, totalBytes))
        }
        controller.enqueue(value)
      } catch (err) {
        disarm()
        controller.error(err)
      }
    },
    cancel(reason) {
      disarm()
      return reader.cancel(reason)
    },
  })

  return { contentType, size, filename, stream }
}

/** The longest 429 wait the client takes on its own, in seconds. */
export const MAX_RETRY_AFTER_S = 60
// Spreads retries a little so that bots on one host do not return at once.
const RETRY_JITTER_MS = 250
