import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { timerMs, trimSlash } from '../src/util.ts'

describe('trimSlash', () => {
  test('drops trailing slashes only', () => {
    assert.equal(trimSlash('https://talk.example.org///'), 'https://talk.example.org')
    assert.equal(trimSlash('https://talk.example.org/path'), 'https://talk.example.org/path')
    assert.equal(trimSlash('///'), '')
    assert.equal(trimSlash(''), '')
  })

  test('takes linear time on 100,000 slashes followed by another character, and at the end', () => {
    const slashes = '/'.repeat(100_000)
    const start = performance.now()
    assert.equal(trimSlash(`${slashes}x`), `${slashes}x`)
    assert.equal(trimSlash(`x${slashes}`), 'x')
    const took = performance.now() - start
    assert.ok(took < 200, `took ${took} ms`)
  })
})

describe('timerMs', () => {
  test('keeps what a timer can use, takes the default for the rest', () => {
    for (const ms of [1, 1500.5, 2 ** 31 - 1]) assert.equal(timerMs(ms, 7), ms)
    for (const ms of [undefined, null as never, 0, 0.5, -5, Number.NaN, Infinity, 2 ** 31]) assert.equal(timerMs(ms, 7), 7)
  })

  test('gives a number for the text of an environment variable', () => {
    assert.equal(timerMs('5000' as never, 7), 5000)
    assert.equal(timerMs('' as never, 7), 7)
    assert.equal(timerMs('soon' as never, 7), 7)
  })
})
