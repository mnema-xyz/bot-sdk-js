// The bot token must not surface through console.log, util.inspect or
// JSON.stringify of the client, REST or gateway objects.
import assert from 'node:assert/strict'
import { inspect } from 'node:util'
import { test } from 'node:test'
import { Client, Gateway, Intents, RestClient } from '../src/index.ts'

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
