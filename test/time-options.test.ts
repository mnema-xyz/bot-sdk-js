// A time that no timer can use (for example Number() of an unset variable, which
// is NaN) means the option's default. A timer would take it as "at once".
import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { Gateway, RestClient, type BackoffOptions, type GatewayOptions, type RestOptions, type WebSocketLike } from '../src/index.ts'
import { startFakeGateway, type FakeGateway } from './helpers/fakeGateway.ts'
import { sendJson, startHttpServer, type Handler, type TestHttpServer } from './helpers/httpServer.ts'

const UNUSABLE = [0, 0.5, -5, Number.NaN, Infinity, 2 ** 31]

let fake: FakeGateway | undefined
let gw: Gateway | undefined
let server: TestHttpServer | undefined

afterEach(async () => {
  await gw?.close()
  await fake?.close()
  await server?.close()
  gw = fake = server = undefined
})

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** How many connections a bot opens in 200 ms when each one ends at once with `code`. */
async function connections(code: number, reconnect: BackoffOptions): Promise<number> {
  let n = 0
  const webSocketFactory = (): WebSocketLike => {
    n++
    const addEventListener = (type: string, listener: (ev: never) => void) => {
      if (type === 'close') setImmediate(() => listener({ code, reason: '' } as never))
    }
    return { readyState: 0, send() {}, close() {}, addEventListener }
  }
  const g = new Gateway({ token: 'mnb_t', intents: 1, url: 'ws://127.0.0.1:9', reconnect, webSocketFactory, random: () => 0 })
  void g.connect().catch(() => {})
  await wait(200)
  await g.close()
  return n
}

/** The first op a bot sends on the connection after a short drop: 6 resumes, 2 identifies. */
async function opAfterDrop(extra: Partial<GatewayOptions>): Promise<number> {
  fake = await startFakeGateway()
  gw = new Gateway({ token: 'mnb_t', intents: 1, url: fake.url, reconnect: { minDelayMs: 10, maxDelayMs: 40 }, ...extra })
  await gw.connect()
  ;(await fake.server.nextSocket()).destroy()
  return (await (await fake.server.nextSocket()).waitFor((f) => f.op === 2 || f.op === 6)).op
}

describe('gateway times that no timer can use mean the default', () => {
  const cases: [keyof BackoffOptions, number, BackoffOptions][] = [
    ['minDelayMs', 1006, {}],
    ['maxDelayMs', 1006, {}],
    ['rateLimitedDelayMs', 4008, { minDelayMs: 10, maxDelayMs: 40 }],
  ]
  for (const [option, code, others] of cases) {
    test(`reconnect.${option}: the bot waits before it connects again`, async () => {
      const seen = await Promise.all(UNUSABLE.map((v) => connections(code, { ...others, [option]: v })))
      assert.deepEqual(seen, UNUSABLE.map(() => 1), `connections in 200 ms with ${UNUSABLE.join(', ')}`)
    })
  }

  test('resumeWindowMs: NaN resumes a short drop like the default', async () => {
    assert.equal(await opAfterDrop({ resumeWindowMs: Number.NaN }), 6)
  })
})

describe('the other values of resumeWindowMs keep their meaning', () => {
  for (const [value, op] of [[-1, 2], [Infinity, 6]] as const) {
    test(`${value} ${op === 6 ? 'always' : 'never'} resumes`, async () => {
      assert.equal(await opAfterDrop({ resumeWindowMs: value }), op)
    })
  }
})

describe('rest times that no timer can use mean the default', () => {
  const late: Handler = (_req, res) => void setTimeout(() => sendJson(res, 200, { id: 'x' }), 20)
  const silent: Handler = () => {}

  async function client(handler: Handler, extra: Partial<RestOptions> = {}): Promise<RestClient> {
    server = await startHttpServer(handler)
    return new RestClient({ baseUrl: server.url, token: 'mnb_t', ...extra })
  }

  const file = { file: Buffer.from('x'), name: 'a.txt' }
  const calls: [string, (rest: RestClient, timeoutMs: number) => Promise<unknown>][] = [
    ['request', (rest, timeoutMs) => rest.request('GET', '/users/@me', { timeoutMs })],
    ['uploadFile', (rest, timeoutMs) => rest.uploadFile('c', file, { timeoutMs })],
    ['downloadAttachment', async (rest, timeoutMs) => new Response((await rest.downloadAttachment('a', { timeoutMs })).stream).json()],
  ]

  // A fraction is a usable time, but AbortSignal.timeout takes whole numbers only.
  for (const value of [...UNUSABLE, 1500.5]) {
    test(`timeoutMs ${value} does not fail a request`, async () => {
      const rest = await client(late)
      assert.deepEqual(await new RestClient({ baseUrl: server!.url, token: 'mnb_t', timeoutMs: value }).getMe(), { id: 'x' })
      for (const [name, call] of calls) assert.deepEqual(await call(rest, value), { id: 'x' }, name)
    })
  }

  for (const [name, call] of calls) {
    test(`${name}: the default is the client's timeoutMs`, async () => {
      const rest = await client(silent, { timeoutMs: 100 })
      const start = Date.now()
      await assert.rejects(call(rest, Number.NaN), (e: Error) => e.name === 'TimeoutError')
      const ms = Date.now() - start
      assert.ok(ms >= 95 && ms < 5000, `ended after ${ms} ms`)
    })
  }
})
