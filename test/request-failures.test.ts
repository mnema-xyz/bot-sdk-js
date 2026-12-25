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

describe('an answer that breaks off', () => {
  /** Sends the headers and a part of the body, then drops the connection. */
  const cut = (status: number): Handler => (_req, res) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': '100' })
    res.write('{"id":', () => res.socket!.destroy())
  }

  for (const status of [200, 400, 429]) {
    test(`with status ${status} is a RequestFailedError`, async () => {
      const rest = await client(cut(status))
      const err = await caught(rest.getMe())
      assert.ok(err instanceof RequestFailedError, String(err))
      assert.equal(err.path, '/users/@me')
      assert.ok(err.cause instanceof Error)
    })
  }

  test('also while a download is refused', async () => {
    const rest = await client(cut(404))
    assert.ok((await caught(rest.downloadAttachment('a'))) instanceof RequestFailedError)
  })

  test('leaves an interaction token out', async () => {
    const body = new ReadableStream({ pull: (c) => c.error(new Error('lost /interactions/i/secret-token/followups')) })
    const rest = new RestClient({ baseUrl: 'https://talk.example.org', token: 'mnb_t', fetch: async () => new Response(body) })
    const err = (await caught(rest.createFollowup('i', 'secret-token', { content: 'x' }))) as RequestFailedError
    assert.ok(err instanceof RequestFailedError)
    assert.doesNotMatch(`${err.message} ${err.path} ${String(err.cause)}`, /secret-token/)
  })

  test('an abort or a timeout in the middle of it stays what it is', async () => {
    const rest = await client((_req, res) => void res.writeHead(200, { 'Content-Length': '100' }).write('x'))
    const abort = new AbortController()
    const reason = new Error('shutting down')
    setTimeout(() => abort.abort(reason), 100)
    assert.equal(await caught(rest.request('GET', '/channels', { signal: abort.signal })), reason)
    assert.equal(((await caught(rest.request('GET', '/channels', { timeoutMs: 100 }))) as Error).name, 'TimeoutError')
  })
})
