// The bot token must not surface through console.log, util.inspect or
// JSON.stringify of the client, REST or gateway objects.
import assert from 'node:assert/strict'
import { inspect } from 'node:util'
import { describe, test } from 'node:test'
import { Client, Gateway, Intents, RestClient } from '../src/index.ts'
import { startFakeGateway } from './helpers/fakeGateway.ts'

const TOKEN = 'mnb_super_secret_token_value'

function dump(v: unknown): string {
  return inspect(v, { depth: 10, showHidden: true }) + JSON.stringify(v, (_k, x) => x) + Object.getOwnPropertyNames(v as object).join()
}

test('RestClient does not expose the bot token', () => {
  const rest = new RestClient({ baseUrl: 'https://talk.example.com', token: TOKEN })
  assert.ok(!dump(rest).includes(TOKEN))
})

test('Gateway does not expose the bot token', () => {
  const gw = new Gateway({ token: TOKEN, intents: [Intents.GuildMessages], url: 'wss://talk.example.com/gw' })
  assert.ok(!dump(gw).includes(TOKEN))
})

test('Client does not expose the bot token', () => {
  const c = new Client({ baseUrl: 'https://talk.example.com', token: TOKEN, intents: [Intents.GuildMessages] })
  assert.ok(!dump(c).includes(TOKEN))
})

describe('a token with characters around or in it', () => {
  test('white space around it is dropped, for REST and for the gateway', async () => {
    const fake = await startFakeGateway((_req, res) => void res.writeHead(200).end())
    const gw = new Gateway({ token: ' mnb_secret\n', intents: 0, url: fake.url })
    try {
      await gw.connect()
      const sock = fake.server.sockets[0]!
      assert.equal(sock.request.headers.authorization, 'Bot mnb_secret')
      assert.equal((await sock.waitForOp(2)).d.token, 'mnb_secret')
      let sent: unknown
      const fetch = async (_url: unknown, init?: RequestInit) => ((sent = init?.headers), Response.json({}))
      await new RestClient({ baseUrl: fake.httpUrl, token: 'mnb_secret\r\n', fetch }).getMe()
      assert.equal((sent as Record<string, string>).Authorization, 'Bot mnb_secret')
    } finally {
      await gw.close()
      await fake.close()
    }
  })

  const base = { baseUrl: 'https://talk.example.org', url: 'ws://127.0.0.1:9/g', intents: 0 }

  // Node's own error quotes the header it cannot send.
  for (const token of ['mnb_sec\nret', 'mnb_sec\u0000ret', 'mnb_sec\u2013ret']) {
    test(`${JSON.stringify(token)} cannot be sent, and is not quoted`, { timeout: 3000 }, async () => {
      const seen: unknown[] = []
      const logger = { debug: (m: string) => seen.push(m), warn: (m: string) => seen.push(m), error: (m: string) => seen.push(m) }
      await new RestClient({ ...base, token, logger }).getMe().then(() => assert.fail('it was sent'), (e: unknown) => seen.push(e))
      const gw = new Gateway({ ...base, token, logger })
      gw.on('error', (e) => seen.push(e))
      await gw.connect().then(() => assert.fail('it was sent'), (e: unknown) => seen.push(e))
      assert.ok(seen.length >= 3)
      assert.doesNotMatch(inspect(seen, { depth: 10, showHidden: true }), /mnb_/)
    })
  }

  test('a fetch of your own that quotes the header does not bring it into the error', async () => {
    const fetch = async (_url: unknown, init?: RequestInit) => {
      throw new Error(`cannot send ${(init!.headers as Record<string, string>).Authorization}`)
    }
    const err: unknown = await new RestClient({ ...base, token: TOKEN, fetch }).getMe().catch((e: unknown) => e)
    assert.match((err as Error).message, /cannot send Bot :token$/)
    assert.ok(!dump(err).includes(TOKEN))
  })

  // Which tokens exist is the server's to say; a test server may know others.
  for (const [what, token, sent] of [
    ['with a space', 'my token', 'my token'], ['with an accent', 'mné', 'mn\u00e9'], ['read as a Buffer', Buffer.from('mnb_t\n'), 'mnb_t'],
  ] as const) {
    test(`a token ${what} is sent, by REST and by the gateway`, async () => {
      const fake = await startFakeGateway((req, res) => void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(req.headers.authorization)))
      const gw = new Gateway({ ...base, url: fake.url, token: token as string })
      try {
        assert.equal(await new RestClient({ baseUrl: fake.httpUrl, token: token as string }).getMe(), `Bot ${sent}`)
        await gw.connect()
        assert.equal((await fake.server.sockets[0]!.waitForOp(2)).d.token, sent)
      } finally {
        await gw.close()
        await fake.close()
      }
    })
  }
})
