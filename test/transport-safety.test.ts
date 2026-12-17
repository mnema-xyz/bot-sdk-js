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
