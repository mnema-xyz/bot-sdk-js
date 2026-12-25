// What a request throws when it does not get its whole answer.
import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { RequestFailedError, RestClient } from '../src/index.ts'
import { startHttpServer, type Handler, type TestHttpServer } from './helpers/httpServer.ts'

let server: TestHttpServer | undefined

afterEach(async () => {
  await server?.close()
  server = undefined
})

async function client(handler: Handler): Promise<RestClient> {
  server = await startHttpServer(handler)
  return new RestClient({ baseUrl: server.url, token: 'mnb_t' })
}

const caught = (p: Promise<unknown>): Promise<unknown> => p.then(() => assert.fail('it did not reject'), (e: unknown) => e)

describe('an abort with a reason of its own', () => {
  const file = { file: new Uint8Array(1), name: 'a.bin' }
  const calls: [string, (rest: RestClient, signal: AbortSignal) => Promise<unknown>][] = [
    ['request', (rest, signal) => rest.request('GET', '/channels', { signal })],
    ['uploadFile', (rest, signal) => rest.uploadFile('c', file, { signal })],
    ['downloadAttachment', (rest, signal) => rest.downloadAttachment('a', { signal })],
  ]
  for (const [name, call] of calls) {
    for (const reason of [new Error('shutting down'), 'a text']) {
      test(`${name} throws the reason (${typeof reason}) as it is`, async () => {
        const abort = new AbortController()
        const rest = await client(() => abort.abort(reason)) // the request has arrived, no answer comes
        assert.equal(await caught(call(rest, abort.signal)), reason)
      })
    }
  }

  test('another failure is still a RequestFailedError, also when the signal was aborted', async () => {
    const abort = new AbortController()
    const fetch = async () => {
      abort.abort(new Error('mine'))
      throw new Error('socket hang up')
    }
    const rest = new RestClient({ baseUrl: 'https://talk.example.org', token: 'mnb_t', fetch })
    const err = await caught(rest.request('GET', '/channels', { signal: abort.signal }))
    assert.ok(err instanceof RequestFailedError)
    assert.match(err.message, /socket hang up/)
  })
})
