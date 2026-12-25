// connect() has to end: with READY, or with an error that says what is wrong.
// Before 3.8.0 options that no connection could ever be made with left it
// pending while the bot connected again and again.
import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { Client, FrameTooLargeError, Gateway, Intents, ValidationError, type GatewayOptions, type PresenceData } from '../src/index.ts'
import { startFakeGateway, type FakeGateway } from './helpers/fakeGateway.ts'

let fake: FakeGateway | undefined
let gw: Gateway | undefined

afterEach(async () => {
  await gw?.close()
  await fake?.close()
  gw = fake = undefined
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
