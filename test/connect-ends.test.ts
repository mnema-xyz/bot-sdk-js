// connect() has to end: with READY, or with an error that says what is wrong.
// Options that no connection could ever be made with used to leave it pending
// while the bot connected again and again.
import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { Client, FrameTooLargeError, Gateway, Intents, ValidationError, type ClientOptions, type GatewayOptions, type PresenceData, type WebSocketLike } from '../src/index.ts'
import { startFakeGateway, type FakeGateway } from './helpers/fakeGateway.ts'

let fake: FakeGateway | undefined
let gw: Gateway | undefined
let bot: Client | undefined

afterEach(async () => {
  await gw?.close()
  await bot?.close()
  await fake?.close()
  gw = bot = fake = undefined
})

const options = (extra: object): GatewayOptions => ({ token: 'mnb_t', intents: 0, url: 'ws://127.0.0.1:9/g', ...extra })

/** The `d` of the IDENTIFY a bot with these options sends. */
async function identified(extra: object): Promise<any> {
  fake = await startFakeGateway()
  gw = new Gateway(options({ url: fake.url, ...extra }))
  await gw.connect()
  return (await fake.server.sockets[0]!.waitForOp(2)).d
}

describe('intents that cannot be sent', () => {
  // The server closes an IDENTIFY with 4002 when it cannot decode the number.
  const cases: [string, unknown][] = [
    ['left out', undefined], ['null', null], ['text', '512'], ['a bigint', 512n], ['a list with a bigint', [512n]],
    ['an object', {}], ['a fraction', 1.5], ['NaN', Number.NaN], ['too large for the server', 1e30],
  ]
  for (const [what, intents] of cases) {
    test(`${what}: the constructor says so`, () => {
      assert.throws(() => new Gateway(options({ intents })), { name: 'TypeError', message: /^intents must be the sum/ })
      const client = { baseUrl: 'https://talk.example.org', token: 'mnb_t', intents: intents as number }
      assert.throws(() => new Client(client), /^TypeError: intents must be the sum/)
    })
  }

  test('the message names the type: "512" is not 512', () => {
    assert.throws(() => new Gateway(options({ intents: '512' })), /got 512 \(string\)$/)
  })

  for (const [what, intents, sent] of [
    ['0', 0, 0], ['a sum', Intents.Guilds | Intents.GuildMessages, 513], ['a list', [1, 512], 513],
    ['an empty list', [], 0], ['a list with a gap', [512, undefined], 512],
  ] as const) {
    test(`${what} is sent as ${sent}`, async () => assert.equal((await identified({ intents })).intents, sent))
  }
})

describe('a presence that cannot be sent', () => {
  const cases: [string, object][] = [
    ['an unknown status', { status: 'away' }],
    ['the activity type streaming', { status: 'online', activity: { name: 'live', type: 1 } }],
    ['a name that is no text', { status: 'online', activity: { name: 5, type: 0 } }],
    ['a state that is no text', { status: 'online', activity: { name: 'x', type: 4, state: {} } }],
  ]
  for (const [what, presence] of cases) {
    test(`${what}: the constructor and setPresence say so`, () => {
      assert.throws(() => new Gateway(options({ presence })), ValidationError)
      gw = new Gateway(options({}))
      assert.throws(() => gw!.setPresence(presence as PresenceData), ValidationError)
    })
  }

  test('offline is a status: IDENTIFY and setPresence send it, the server shows invisible', async () => {
    assert.equal((await identified({ presence: { status: 'offline' } })).presence.status, 'offline')
    gw!.setPresence({ status: 'offline', activity: null })
    assert.deepEqual((await fake!.server.sockets[0]!.waitForOp(3)).d, { since: null, afk: false, status: 'offline', activities: [] })
  })

  test('a custom activity needs only its state', async () => {
    const d = await identified({ presence: { status: 'online', activity: { type: 4, state: 'busy' } } })
    assert.deepEqual(d.presence.activities, [{ type: 4, state: 'busy' }])
  })

  test('a very long activity is cut, so the next IDENTIFY still fits', { timeout: 3000 }, async () => {
    fake = await startFakeGateway(undefined, { resumable: false })
    gw = new Gateway(options({ url: fake.url, reconnect: { minDelayMs: 10, maxDelayMs: 20 } }))
    await gw.connect()
    gw.setPresence({ status: 'online', activity: { name: '\u{1F600}'.repeat(970), type: 0 } }) // an op 3 of just under 4096 bytes
    const ready = new Promise((r) => gw!.once('ready', r))
    fake.server.sockets[0]!.destroy()
    await ready
    const sent = (await fake.server.sockets[1]!.waitForOp(2)).d.presence.activities[0].name
    assert.equal(sent, '\u{1F600}'.repeat(256))
  })
})

describe('properties that cannot be sent', () => {
  test('the constructor says so', () => {
    assert.throws(() => new Gateway(options({ properties: { os: 1n } })), TypeError)
    assert.throws(() => new Gateway(options({ properties: 'x' })), /properties must be an object/)
    assert.throws(() => new Gateway(options({ properties: { os: 'x'.repeat(5000) } })), FrameTooLargeError)
  })
})

describe('an address the bot must not or cannot dial', () => {
  const fast = { reconnect: { minDelayMs: 10, maxDelayMs: 20 } }

  /** A client whose server names `url` in GET /gateway. */
  function client(url: string | undefined, extra: Partial<ClientOptions>): Client {
    const fetch = (async (input: RequestInfo | URL) => Response.json(String(input).endsWith('/gateway') ? { url } : { id: 'u' })) as typeof globalThis.fetch
    bot = new Client({ baseUrl: 'https://talk.example.org', token: 'mnb_t', intents: 0, gateway: fast, ...extra, rest: { ...extra.rest, fetch } })
    return bot
  }

  for (const [what, url, extra] of [
    ['a foreign ws:// with allowForeignGateway', 'ws://other.example.org/g', { allowForeignGateway: true }],
    ['an http base with allowInsecure for REST only', 'ws://lan.example.org/g', { baseUrl: 'http://lan.example.org', rest: { allowInsecure: true } }],
  ] as const) {
    test(`${what}: connect() rejects and the bot stops`, { timeout: 3000 }, async () => {
      const c = client(url, extra)
      const errors: Error[] = []
      c.on('error', (e) => errors.push(e))
      await assert.rejects(c.connect(), { name: 'TypeError', message: /plain-text/ })
      await new Promise((r) => setTimeout(r, 60))
      assert.equal(errors.length, 1)
    })
  }

  for (const url of ['talk.example.org/g', 'https://talk.example.org/g', '']) {
    test(`"${url}": connect() rejects`, { timeout: 3000 }, async () => {
      gw = new Gateway(options({ url: async () => url, ...fast }))
      await assert.rejects(gw.connect(), /must be a ws:\/\/ or wss:\/\/ URL/)
    })
  }

  test('GET /gateway without an address: it is derived from baseUrl', async () => {
    const dialled: string[] = []
    const webSocketFactory = (url: string): WebSocketLike => (dialled.push(url), { readyState: 1, send() {}, close() {}, addEventListener() {} })
    const c = client(undefined, { allowForeignGateway: true, gateway: { webSocketFactory } })
    const connecting = c.connect().catch(() => {})
    await new Promise<void>((r) => c.on('debug', (m) => m.startsWith('connecting to') && setImmediate(r)))
    await c.close()
    await connecting
    assert.deepEqual(dialled, ['wss://talk.example.org/api/bot/v1/gateway'])
  })

  test('an address that cannot be found right now is asked for again', { timeout: 3000 }, async () => {
    fake = await startFakeGateway()
    let asked = 0
    const url = async () => {
      if (++asked < 3) throw new TypeError('fetch failed')
      return fake!.url
    }
    gw = new Gateway(options({ url, ...fast }))
    gw.on('error', () => {})
    await gw.connect()
    assert.equal(asked, 3)
  })

  test('a bot that was online keeps trying when a later address is refused', { timeout: 3000 }, async () => {
    fake = await startFakeGateway()
    let asked = 0
    gw = new Gateway(options({ url: async () => (++asked === 2 ? 'ws://other.example.org/g' : fake!.url), ...fast }))
    gw.on('error', () => {})
    await gw.connect()
    const resumed = new Promise<void>((r) => gw!.once('resumed', r))
    fake.server.sockets[0]!.destroy()
    await resumed
    assert.equal(asked, 3)
  })
})
