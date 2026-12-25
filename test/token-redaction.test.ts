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

  for (const token of ['mnb_sec\nret', 'mnb_sec ret', 'mnb_sec\u2013ret', 'mnb_sec\u0000ret']) {
    test(`${JSON.stringify(token)} is refused without being quoted`, () => {
      const quiet = (e: Error) => e instanceof TypeError && !/mnb_|sec|ret/.test(e.message)
      assert.throws(() => new RestClient({ baseUrl: 'https://talk.example.org', token }), quiet)
      assert.throws(() => new Gateway({ url: 'wss://talk.example.org/g', token, intents: 0 }), quiet)
    })
  }

  test('white space alone is no token', () => {
    assert.throws(() => new RestClient({ baseUrl: 'https://talk.example.org', token: ' \n' }), /token is required/)
  })
})
