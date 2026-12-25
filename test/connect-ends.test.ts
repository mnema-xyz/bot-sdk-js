// connect() has to end: with READY, or with an error that says what is wrong.
// Options that no connection could ever be made with used to leave it pending
// while the bot connected again and again.
import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { Client, FrameTooLargeError, Gateway, Intents, RestClient, ValidationError, type ClientOptions, type GatewayOptions, type PresenceData, type WebSocketLike } from '../src/index.ts'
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

/** connect() of a gateway with these options has to reject at once: it dials nothing, stops, and tells the error listeners. */
async function refused(extra: object, expected: object): Promise<void> {
  const dialled: string[] = []
  const errors: Error[] = []
  const url = async () => (dialled.push('asked'), 'ws://127.0.0.1:9/g')
  gw = new Gateway(options({ url, ...extra }))
  gw.on('error', (e) => errors.push(e))
  await assert.rejects(gw.connect(), expected)
  assert.deepEqual(dialled, [])
  assert.equal(errors.length, 1)
}

describe('intents that cannot be sent', () => {
  // The server closes an IDENTIFY with 4002 when it cannot decode the number.
  const cases: [string, unknown, string][] = [
    ['left out', undefined, 'undefined'], ['null', null, 'null'], ['text', '512', 'string'], ['a bigint', 512n, 'bigint'],
    ['a list with a bigint', [512n], 'object'], ['an object', {}, 'object'], ['a fraction', 1.5, '1.5'], ['NaN', Number.NaN, 'NaN'],
    ['too large for the server', 1e30, '1e+30'],
  ]
  for (const [what, intents, got] of cases) {
    test(`${what}: connect() says so`, { timeout: 3000 }, async () => {
      await refused({ intents }, { name: 'TypeError', message: new RegExp(`^intents must be the sum.*, got ${got.replace('+', '\\+')}$`) })
    })
  }

  for (const [what, intents, sent] of [
    ['0', 0, 0], ['a sum', Intents.Guilds | Intents.GuildMessages, 513], ['a list', [1, 512], 513],
    ['an empty list', [], 0], ['a list with a gap', [512, undefined], 512], ['a list with text', ['512'], 512],
    ['a typed array', Uint16Array.of(1, 512), 513],
  ] as const) {
    test(`${what} is sent as ${sent}`, async () => assert.equal((await identified({ intents })).intents, sent))
  }

  test('a token passed as intents, url or maxBytes by mistake is not quoted', { timeout: 3000 }, async () => {
    const secret = 'mnb_secret'
    const quiet = (e: Error) => e instanceof TypeError && !e.message.includes(secret)
    await refused({ intents: secret }, quiet)
    await assert.rejects(new Gateway(options({ url: async () => secret })).connect(), quiet)
    await assert.rejects(new RestClient({ baseUrl: 'https://talk.example.org', token: 'mnb_t' }).downloadAttachment('a', { maxBytes: secret as never }), quiet)
  })
})

describe('options only connect() needs', () => {
  const rest = { fetch: async () => Response.json([]) }
  for (const [what, extra] of [
    ['no intents', {}], ['a wrong presence', { presence: { status: undefined } }], ['wrong properties', { gateway: { properties: 'x' } }],
  ] as const) {
    test(`${what}: a client that only uses REST works`, async () => {
      const c = new Client({ baseUrl: 'https://talk.example.org', token: 'mnb_t', rest, ...extra } as unknown as ClientOptions)
      assert.deepEqual(await c.commands.set([{ name: 'ping', description: 'Replies' }]), [])
    })
  }

  test('a wrong presence can be replaced before connect(), and after connect() refused it', async () => {
    fake = await startFakeGateway()
    gw = new Gateway(options({ url: fake.url, presence: { status: 'away' } }))
    await assert.rejects(gw.connect(), ValidationError)
    gw.setPresence({ status: 'idle' })
    await gw.connect()
    assert.equal((await fake.server.sockets[0]!.waitForOp(2)).d.presence.status, 'idle')
  })

  test('the options may be an instance of a class with getters, and are read when they are needed', async () => {
    fake = await startFakeGateway(undefined, { resumable: false })
    const { url } = fake
    let turn = 0
    class Config {
      get token() { return `mnb_${turn}` }
      get intents() { return turn }
      get url() { return url }
      get reconnect() { return { minDelayMs: 10, maxDelayMs: 20 } }
    }
    gw = new Gateway(new Config())
    await gw.connect()
    turn = 1
    const ready = new Promise((r) => gw!.once('ready', r))
    fake.server.sockets[0]!.destroy()
    await ready
    const { d } = await fake.server.sockets[1]!.waitForOp(2)
    assert.deepEqual([d.token, d.intents, fake.server.sockets[1]!.request.headers.authorization], ['mnb_1', 1, 'Bot mnb_1'])
  })
})

describe('a presence that cannot be sent', () => {
  const cases: [string, object][] = [
    ['an unknown status', { status: 'away' }],
    ['the activity type streaming', { status: 'online', activity: { name: 'live', type: 1 } }],
    ['a name that is no text', { status: 'online', activity: { name: { de: 'x' }, type: 0 } }],
    ['a state that is no text', { status: 'online', activity: { name: 'x', type: 4, state: [] } }],
  ]
  for (const [what, presence] of cases) {
    test(`${what}: connect() and setPresence say so`, { timeout: 3000 }, async () => {
      await refused({ presence }, ValidationError)
      assert.throws(() => gw!.setPresence(presence as PresenceData), ValidationError)
    })
  }

  // JSON decides what the server gets.
  for (const [what, name, sent] of [
    ['a number', 5, '5'], ['a bigint', 5n, '5'], ['a String object', new String('x'), 'x'], ['a URL', new URL('https://a.example/'), 'https://a.example/'],
    ['null', null, undefined], ['a function', () => 'x', undefined],
  ] as const) {
    test(`${what} as the name is sent as ${sent}`, async () => {
      const d = await identified({ presence: { status: 'online', activity: { name, type: 0 } } })
      assert.equal(d.presence.activities[0].name, sent)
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

  test('white space does not use up a long activity: the server joins it', async () => {
    const d = await identified({ presence: { status: 'online', activity: { name: `${' '.repeat(400)}x\n\n y`, type: 0 } } })
    assert.equal(d.presence.activities[0].name, ' x y')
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

describe('properties', () => {
  test('connect() says when they cannot be sent', { timeout: 3000 }, async () => {
    await refused({ properties: { os: 1n } }, TypeError)
    for (const properties of ['x', [], 5, new Date()]) await refused({ properties }, /^TypeError: properties must be an object, got /)
    await refused({ properties: { os: 'x'.repeat(5000) } }, FrameTooLargeError)
  })

  test('JSON decides what the server gets: a function is left out', async () => {
    assert.equal((await identified({ properties: () => 1 })).properties, undefined)
  })

  test('null means the default, as leaving them out', async () => {
    assert.equal((await identified({ properties: null })).properties.device, 'mnema-talk-sdk')
  })
})

const fast = { reconnect: { minDelayMs: 10, maxDelayMs: 20 } }

describe('an address the bot must not or cannot dial', () => {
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

})

describe('an address that may work later, or for somebody else', () => {
  test('an address the SDK would refuse is up to a factory of its own', async () => {
    fake = await startFakeGateway()
    const webSocketFactory = (url: string, headers: Record<string, string>) =>
      new WebSocket(url.replace(/^http/, 'ws'), { headers } as never) as unknown as WebSocketLike
    gw = new Gateway(options({ url: fake.url.replace(/^ws/, 'http'), webSocketFactory }))
    await gw.connect()
  })

  test('a factory that fails for the moment is asked again', { timeout: 3000 }, async () => {
    fake = await startFakeGateway()
    let asked = 0
    const webSocketFactory = (url: string, headers: Record<string, string>) => {
      if (++asked < 3) throw new TypeError('no route yet')
      return new WebSocket(url, { headers } as never) as unknown as WebSocketLike
    }
    gw = new Gateway(options({ url: fake.url, webSocketFactory, ...fast }))
    gw.on('error', () => {})
    await gw.connect()
    assert.equal(asked, 3)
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
