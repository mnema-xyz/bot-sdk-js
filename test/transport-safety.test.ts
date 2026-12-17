import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { Client, Gateway, Intents, RestClient } from '../src/index.ts'
import { startFakeGateway, type FakeGateway } from './helpers/fakeGateway.ts'

let fake: FakeGateway | undefined
let client: Client | undefined
let gw: Gateway | undefined

afterEach(async () => {
  await client?.close()
  await gw?.close()
  await fake?.close()
  client = undefined
  gw = undefined
  fake = undefined
})

describe('plain-text base URLs', () => {
  test('RestClient and Client refuse http:// for a remote host', () => {
    assert.throws(() => new RestClient({ baseUrl: 'http://talk.example.org', token: 'mnb_t' }), /plain-text/)
    assert.throws(() => new Client({ baseUrl: 'http://talk.example.org', token: 'mnb_t', intents: 1 }), /plain-text/)
  })

  test('loopback http and https are accepted, allowInsecure opts a remote http in', () => {
    new RestClient({ baseUrl: 'http://127.0.0.1:8080', token: 'mnb_t' })
    new RestClient({ baseUrl: 'http://localhost:8080', token: 'mnb_t' })
    new RestClient({ baseUrl: 'https://talk.example.org', token: 'mnb_t' })
    new Client({ baseUrl: 'http://talk.example.org', token: 'mnb_t', intents: 1, allowInsecure: true })
  })
})

describe('plain-text gateway URLs', () => {
  const noFactory = () => {
    throw new Error('the socket must not be opened')
  }

  test('a Gateway built directly refuses a remote ws:// URL, allowInsecure and loopback pass', () => {
    assert.throws(() => new Gateway({ token: 'mnb_t', intents: 1, url: 'ws://talk.example.org/g' }), /plain-text/)
    new Gateway({ token: 'mnb_t', intents: 1, url: 'ws://talk.example.org/g', allowInsecure: true })
    new Gateway({ token: 'mnb_t', intents: 1, url: 'ws://127.0.0.1:1/g' })
    new Gateway({ token: 'mnb_t', intents: 1, url: 'wss://talk.example.org/g' })
  })

  test('Client refuses options.gateway.url that is a remote ws:// URL', () => {
    assert.throws(
      () => new Client({ baseUrl: 'https://talk.example.org', token: 'mnb_t', intents: 1, gateway: { url: 'ws://talk.example.org/g' } }),
      /plain-text/,
    )
  })

  test('a url function that resolves to a remote ws:// URL is refused before dialling', async () => {
    gw = new Gateway({ token: 'mnb_t', intents: 1, url: async () => 'ws://talk.example.org/g', webSocketFactory: noFactory })
    const errors: Error[] = []
    gw.on('error', (e) => errors.push(e))
    void gw.connect().catch(() => undefined)
    const deadline = Date.now() + 2000
    while (errors.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10))
    assert.match(errors[0]?.message ?? '', /plain-text/)
    assert.ok(!errors.some((e) => /must not be opened/.test(e.message)))
  })

  test('an https base does not take a ws:// gateway from GET /gateway, even on the same host', async () => {
    const dialled: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const u = String(input)
      const body = u.endsWith('/gateway') ? { url: 'ws://talk.example.org/api/bot/v1/gateway' } : { id: 'u', bot: true }
      return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch
    client = new Client({
      baseUrl: 'https://talk.example.org',
      token: 'mnb_t',
      intents: 1,
      rest: { fetch: fetchImpl },
      gateway: {
        webSocketFactory: (url) => {
          dialled.push(url)
          throw new Error('stop')
        },
      },
    })
    client.on('error', () => undefined)
    void client.connect().catch(() => undefined)
    const deadline = Date.now() + 2000
    while (dialled.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10))
    assert.deepEqual(dialled, ['wss://talk.example.org/api/bot/v1/gateway'])
  })

  test('allowForeignGateway cannot reach a remote ws://', async () => {
    const dialled: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const body = String(input).endsWith('/gateway') ? { url: 'ws://evil.example.org/g' } : { id: 'u', bot: true }
      return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch
    client = new Client({
      baseUrl: 'https://talk.example.org',
      token: 'mnb_t',
      intents: 1,
      allowForeignGateway: true,
      rest: { fetch: fetchImpl },
      gateway: { webSocketFactory: (url) => (dialled.push(url), noFactory()) },
    })
    const errors: Error[] = []
    client.on('error', (e) => errors.push(e))
    void client.connect().catch(() => undefined)
    const deadline = Date.now() + 2000
    while (errors.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10))
    assert.deepEqual(dialled, [])
    assert.match(errors[0]?.message ?? '', /plain-text/)
  })
})

describe('the address GET /gateway names', () => {
  async function connectWith(gatewayUrl: (real: string) => string, extra: { allowForeignGateway?: boolean } = {}): Promise<FakeGateway> {
    const f = await startFakeGateway((req, res) => {
      res.setHeader('Content-Type', 'application/json')
      if (req.url === '/api/bot/v1/users/@me') return void res.end(JSON.stringify({ id: 'u', bot: true }))
      if (req.url === '/api/bot/v1/gateway') return void res.end(JSON.stringify({ url: gatewayUrl(fake!.url) }))
      res.writeHead(204).end()
    })
    fake = f
    client = new Client({ baseUrl: f.httpUrl, token: 'mnb_t', intents: Intents.GuildMessages, ...extra })
    return f
  }

  test('a foreign host is not dialled with the token: the address is derived from baseUrl', async () => {
    const f = await connectWith(() => 'ws://evil.invalid:1/api/bot/v1/gateway')
    const debug: string[] = []
    client!.on('debug', (m) => debug.push(m))
    await client!.connect().catch(() => undefined)
    assert.ok(debug.some((m) => m.includes('another host')))
    assert.ok(debug.every((m) => !m.includes('evil.invalid')))
    void f
  })

  test('the same host is dialled', async () => {
    const f = await connectWith((real) => real)
    await client!.connect()
    assert.equal(f.server.sockets.length, 1)
  })
})

describe('inbound frame size', () => {
  test('a frame over 4 MiB drops the connection instead of being parsed', async () => {
    fake = await startFakeGateway()
    gw = new Gateway({ token: 'mnb_t', intents: 1, url: fake.url, reconnect: { minDelayMs: 10, maxDelayMs: 40, rateLimitedDelayMs: 300 }, random: () => 0 })
    const closes: number[] = []
    gw.on('close', (i) => closes.push(i.code))
    await gw.connect()
    const sock = fake.server.sockets[0]!
    sock.send({ op: 0, t: 'MESSAGE_CREATE', s: 99, d: { content: 'x'.repeat(4 * 1024 * 1024 + 10) } })
    const deadline = Date.now() + 5000
    while (closes.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20))
    assert.deepEqual(closes.slice(0, 1), [1009])
  })
})
