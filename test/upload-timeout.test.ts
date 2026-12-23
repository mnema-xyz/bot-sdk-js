// How long an upload may take: the default grows with the file, and a caller
// can set another limit or cancel.
import assert from 'node:assert/strict'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, test } from 'node:test'
import { RestClient } from '../src/index.ts'
import { sendJson } from './helpers/httpServer.ts'

let stop: (() => void) | undefined

afterEach(() => {
  stop?.()
  stop = undefined
})

async function client(timeoutMs: number, handler: RequestListener): Promise<RestClient> {
  const srv = createServer(handler)
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve))
  stop = () => {
    srv.closeAllConnections()
    srv.close()
  }
  return new RestClient({ baseUrl: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, token: 'mnb_secret', timeoutMs })
}

/** Takes the body in pieces of at most 64 KB with a pause after each: a slow line that never stalls. */
const slowLine: RequestListener = (req, res) => {
  req.on('data', () => {
    req.pause()
    setTimeout(() => req.resume(), 10)
  })
  req.on('end', () => sendJson(res, 201, { id: 'm1' }))
}

/** Takes the body and never answers. */
const silent: RequestListener = (req) => void req.resume()

const file = (bytes: number) => ({ file: Buffer.alloc(bytes), name: 'a.bin' })
const isTimeout = (e: Error) => e.name === 'TimeoutError'

/** How long p took to settle the way `check` expects. */
async function elapsed(check: () => Promise<unknown>): Promise<number> {
  const start = Date.now()
  await check()
  return Date.now() - start
}

describe('the default limit of an upload', () => {
  test('a file that needs longer than timeoutMs arrives while it keeps moving', async () => {
    const rest = await client(200, slowLine)
    const ms = await elapsed(async () => assert.equal((await rest.uploadFile('c', file(4_000_000))).id, 'm1'))
    assert.ok(ms > 200, `the line was not slow: ${ms} ms`)
  })

  test('a form sent through request() gets the same time', async () => {
    const rest = await client(200, slowLine)
    const form = new FormData()
    form.append('content', 'see')
    form.append('file', new Blob([Buffer.alloc(4_000_000)]), 'a.bin')
    assert.deepEqual(await rest.request('POST', '/channels/c/upload', { form }), { id: 'm1' })
  })

  test('is timeoutMs plus one second per 128 KB, then the upload ends', async () => {
    const rest = await client(50, silent)
    const ms = await elapsed(() => assert.rejects(rest.uploadFile('c', file(128 * 1024)), isTimeout))
    assert.ok(ms >= 1000 && ms < 10_000, `ended after ${ms} ms`)
  })

  test('stays a usable timer when timeoutMs is the longest one', async () => {
    const rest = await client(2 ** 31 - 1, slowLine)
    assert.equal((await rest.uploadFile('c', file(200_000))).id, 'm1')
  })

  test('a small file that gets no answer ends after about timeoutMs', async () => {
    const rest = await client(100, silent)
    const ms = await elapsed(() => assert.rejects(rest.uploadFile('c', file(3)), isTimeout))
    assert.ok(ms < 5000, `ended after ${ms} ms`)
  })
})

describe('the options of an upload', () => {
  test('a shorter timeoutMs replaces the default', async () => {
    const rest = await client(15_000, silent)
    const ms = await elapsed(() => assert.rejects(rest.uploadFile('c', file(4_000_000), { timeoutMs: 100 }), isTimeout))
    assert.ok(ms < 5000, `ended after ${ms} ms`)
  })

  test('a longer timeoutMs replaces the default', async () => {
    const rest = await client(50, (_req, res) => void setTimeout(() => sendJson(res, 201, { id: 'm1' }), 300))
    assert.equal((await rest.uploadFile('c', file(3), { timeoutMs: 10_000 })).id, 'm1')
  })

  test('signal cancels an upload under way', async () => {
    const abort = new AbortController()
    const rest = await client(15_000, () => abort.abort())
    const ms = await elapsed(() =>
      assert.rejects(rest.uploadFile('c', file(4_000_000), { signal: abort.signal }), (e: Error) => e.name === 'AbortError'),
    )
    assert.ok(ms < 5000, `ended after ${ms} ms`)
  })
})
