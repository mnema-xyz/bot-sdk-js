import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import { RestClient } from '../src/index.ts'

test('timeoutMs bounds the wait for headers, not the streaming of the body', async () => {
  const srv = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream' })
    let n = 0
    const t = setInterval(() => {
      res.write('x'.repeat(10))
      if (++n >= 15) {
        clearInterval(t)
        res.end()
      }
    }, 100)
  }).listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  const { port } = srv.address() as { port: number }
  const c = new RestClient({ baseUrl: `http://127.0.0.1:${port}`, token: 't' })
  const d = await c.downloadAttachment('11111111-1111-1111-1111-111111111111', { timeoutMs: 1000 })
  let total = 0
  for await (const chunk of d.stream as unknown as AsyncIterable<Uint8Array>) total += chunk.length
  srv.close()
  assert.equal(total, 150)
})

test('a server that never answers still times out', async () => {
  const srv = http.createServer(() => {}).listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  const { port } = srv.address() as { port: number }
  const c = new RestClient({ baseUrl: `http://127.0.0.1:${port}`, token: 't' })
  await assert.rejects(c.downloadAttachment('11111111-1111-1111-1111-111111111111', { timeoutMs: 150 }), (e: Error) => e.name === 'TimeoutError')
  srv.closeAllConnections()
  srv.close()
})
