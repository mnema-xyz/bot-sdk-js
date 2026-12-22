import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Gateway, Intents } from '../src/index.ts'
import { startFakeGateway } from './helpers/fakeGateway.ts'
import { startWsServer } from './helpers/wsServer.ts'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const opts = { token: 'mnb_test', intents: [Intents.Guilds], reconnect: { minDelayMs: 10, maxDelayMs: 40 }, random: () => 0 }

test('a socket that never sends HELLO is dropped and retried', async () => {
  let opened = 0
  const server = await startWsServer(() => {
    opened++
  })
  const g = new Gateway({ ...opts, url: server.url, helloTimeoutMs: 100 })
  void g.connect().catch(() => {})
  await wait(600)
  await g.close()
  await server.close()
  assert.ok(opened > 1, `opened ${opened} sockets`)
})

test('presence set before a drop is sent again after RESUMED', async () => {
  const fake = await startFakeGateway()
  const g = new Gateway({ ...opts, url: fake.url })
  await g.connect()
  const first = await fake.server.nextSocket()
  g.setPresence({ status: 'dnd', activity: { name: 'tests', type: 3 } })
  await first.waitForOp(3)
  const resumed = new Promise<void>((r) => g.once('resumed', r))
  first.destroy()
  const second = await fake.server.nextSocket()
  await second.waitForOp(6)
  await resumed
  const p = await second.waitForOp(3)
  assert.deepEqual(p.d, { since: null, afk: false, status: 'dnd', activities: [{ name: 'tests', type: 3 }] })
  await g.close()
  await fake.close()
})

for (const bad of [0, 0.5, 1e-9, Number.NaN, -5, 2 ** 31, Infinity]) {
  test(`helloTimeoutMs ${bad} falls back to the default and does not drop the connection`, async () => {
    const fake = await startFakeGateway()
    const g = new Gateway({ ...opts, url: fake.url, helloTimeoutMs: bad })
    const ready = await g.connect()
    await wait(150)
    assert.equal(ready.session_id, 'session-1')
    assert.equal(g.session?.id, 'session-1')
    assert.equal((await fake.server.nextSocket()).closed, false)
    await g.close()
    await fake.close()
  })
}
