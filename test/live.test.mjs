import test from 'node:test'
import assert from 'node:assert/strict'
import { call, dispose, engineInfo } from '../lib/ps.js'

const isWin = process.platform === 'win32'

test('live: ping + snapshot（仅 Windows，真实桌面）', { skip: !isWin, timeout: 90000 }, async () => {
  try {
    const pong = await call({ op: 'ping' }, { timeoutMs: 40000 })
    assert.equal(pong.ok, true)
    assert.ok(pong.pshost)
    const snap = await call({ op: 'snapshot', maxElements: 20, maxDepth: 4 }, { timeoutMs: 20000 })
    assert.equal(snap.ok, true, snap.error)
    assert.ok(snap.window && typeof snap.window.title === 'string')
    assert.ok(Array.isArray(snap.elements))
    assert.equal(engineInfo().alive, true)
    console.log('  live ok:', JSON.stringify(snap.window.title), 'elements=', snap.elements.length)
  } finally {
    dispose()
  }
})