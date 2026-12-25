import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { closeAction, FrameTooLargeError, gatewayUrlFor, RestClient } from '../src/index.ts'
import { Outbox } from '../src/gateway/outbox.ts'
import { backoffDelay } from '../src/gateway/policy.ts'
import { bucketKey, WindowLimiter } from '../src/rest/limits.ts'

describe('rest buckets', () => {
  test('channels keep their own buckets, other ids share one', () => {
    const ch = '0b5c2f0e-8d3a-4c1b-9e2f-1a2b3c4d5e6f'
    const msg = '1c6d3f1f-9e4b-4d2c-8f3a-2b3c4d5e6f70'
    assert.equal(bucketKey('POST', `/channels/${ch}/messages`), `post-message:${ch}`)
    assert.equal(bucketKey('POST', `/channels/${ch}/upload`), `post-message:${ch}`)
    assert.equal(bucketKey('PATCH', `/channels/${ch}/messages/${msg}`), `PATCH /channels/${ch}/messages/:id`)
    assert.equal(bucketKey('PUT', `/channels/${ch}/messages/${msg}/reactions/%F0%9F%91%8D/@me`), `PUT /channels/${ch}/messages/:id/reactions`)
    assert.equal(bucketKey('POST', '/interactions/abc/tok/callback'), 'POST /interactions/:id/:token/callback')
  })

  test('a window allows its limit and then says how long to wait', () => {
    const w = new WindowLimiter(5, 5000)
    for (let t = 0; t < 5; t++) {
      assert.equal(w.delay(t * 10), 0)
      w.take(t * 10)
    }
    assert.equal(w.delay(100), 4900)
    assert.equal(w.delay(5000), 0)
  })
})

describe('the wait a 429 asks for', () => {
  const inTwoMinutes = () => new Date(Date.now() + 120_000).toUTCString()
  const cases: [string, unknown, () => string | null, number][] = [
    ['retry_after', 0.5, () => '1', 0.5],
    ['the header when the body has none', undefined, () => '7', 7],
    ['the header when retry_after is 0', 0, () => '120', 120],
    ['a date in the header', undefined, inTwoMinutes, 120],
    ['a date in the header when retry_after is 0', 0, inTwoMinutes, 120],
    ['1 s for a date that has passed', undefined, () => new Date(0).toUTCString(), 1],
    ['1 s for a header that says nothing', 'soon', () => 'later', 1],
    ['1 s without either', undefined, () => null, 1],
    ['0 when the body says so and there is no header', 0, () => null, 0],
  ]
  for (const [what, body, header, seconds] of cases) {
    test(what, async () => {
      const waits: number[] = []
      const fetch = async () => {
        const h = header()
        return Response.json({ retry_after: body }, { status: 429, headers: h === null ? {} : { 'Retry-After': h } })
      }
      const rest = new RestClient({ baseUrl: 'https://talk.example.org', token: 'mnb_t', maxRetries: 0, fetch, onRateLimit: (i) => waits.push(i.retryAfter) })
      await assert.rejects(rest.getMe(), { status: 429 })
      assert.ok(waits.length === 1 && Math.abs(waits[0]! - seconds) <= (seconds === 120 ? 5 : 0), `waits ${waits.join()}`)
    })
  }
})

describe('gateway frames', () => {
  test('a frame over 4096 bytes is refused', () => {
    const o = new Outbox()
    o.attach(() => {})
    assert.throws(() => o.send({ op: 3, d: 'x'.repeat(5000) }), FrameTooLargeError)
    o.reset()
  })

  test('at most 115 ordinary frames a minute, leaving room for heartbeats', () => {
    const sent: string[] = []
    const o = new Outbox()
    o.attach((t) => sent.push(t))
    for (let i = 0; i < 130; i++) o.send({ op: 3, d: i })
    assert.equal(sent.length, 115)
    assert.equal(o.pending, 15)
    for (let i = 0; i < 5; i++) o.send({ op: 1, d: i }, true)
    assert.equal(sent.length, 120)
    o.reset()
    assert.equal(o.pending, 0)
  })
})

describe('gateway frames without a connection', () => {
  test('are not kept: a bot that is closed does not collect them', () => {
    const sent: string[] = []
    const o = new Outbox()
    const send = () => o.send({ op: 3, d: null })
    send()
    assert.equal(o.pending, 0)
    o.attach((t) => sent.push(t))
    send()
    o.reset()
    send()
    assert.equal(o.pending, 0)
    assert.equal(sent.length, 1)
    assert.throws(() => o.send({ op: 3, d: 'x'.repeat(5000) }), FrameTooLargeError)
  })
})

describe('reconnect policy', () => {
  test('close codes map to what happens next', () => {
    assert.equal(closeAction(4004), 'fatal')
    assert.equal(closeAction(4013), 'fatal')
    assert.equal(closeAction(4014), 'fatal')
    assert.equal(closeAction(4008), 'rateLimited')
    assert.equal(closeAction(4000), 'identify')
    assert.equal(closeAction(4005), 'identify')
    assert.equal(closeAction(4009), 'resume')
    assert.equal(closeAction(1006), 'resume')
    assert.equal(closeAction(1013), 'resume')
  })

  test('backoff doubles from 1 s up to 60 s with jitter', () => {
    const o = { minDelayMs: 1000, maxDelayMs: 60_000, rateLimitedDelayMs: 30_000 }
    assert.deepEqual([0, 1, 2, 3].map((n) => backoffDelay(n, o, () => 1)), [1000, 2000, 4000, 8000])
    assert.equal(backoffDelay(10, o, () => 1), 60_000)
    assert.equal(backoffDelay(10, o, () => 0), 30_000)
  })

  test('the gateway address is derived from the server address', () => {
    assert.equal(gatewayUrlFor('https://talk.example.org/'), 'wss://talk.example.org/api/bot/v1/gateway')
    assert.equal(gatewayUrlFor('http://127.0.0.1:8080'), 'ws://127.0.0.1:8080/api/bot/v1/gateway')
  })
})
