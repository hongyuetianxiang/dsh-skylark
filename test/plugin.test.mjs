import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'

const isWin = process.platform === 'win32'

function mockCtx() {
  const tools = new Map()
  const disposers = []
  return {
    tools: { register(t) { tools.set(t.name, t); return () => tools.delete(t.name) } },
    effect(fn) { const d = fn(); disposers.push(d); return d },
    _tools: tools,
    _dispose() { for (const d of disposers) { try { d?.() } catch {} } },
  }
}

test('apply() 注册 4 个工具，schema 合法', () => {
  const ctx = mockCtx()
  apply(ctx)
  assert.deepEqual([...ctx._tools.keys()].sort(), ['sky_act', 'sky_do', 'sky_snapshot', 'sky_status'])
  for (const t of ctx._tools.values()) {
    assert.equal(typeof t.execute, 'function')
    assert.equal(typeof t.output.render, 'function')
    assert.equal(t.parameters.type, 'object')
  }
  ctx._dispose()
})

test('安全闸在工具层生效（不触碰真实桌面）', async () => {
  const ctx = mockCtx()
  apply(ctx)
  const blocked = await ctx._tools.get('sky_act').execute({ op: 'invoke', name: '发送' })
  assert.equal(blocked.blocked, true)
  assert.equal(blocked.needsConfirmation, true)
  assert.match(ctx._tools.get('sky_act').output.render({}, blocked)[0].text, /需要确认/)
  const denied = await ctx._tools.get('sky_act').execute({ op: 'type', text: 'format c:', confirm: true })
  assert.equal(denied.verdict, 'deny')
  assert.equal(denied.blocked, true)
  const dry = await ctx._tools.get('sky_act').execute({ op: 'scroll', dir: 'down', dryRun: true })
  assert.equal(dry.dryRun, true)
  const noMatch = await ctx._tools.get('sky_do').execute({ command: '帮我把周报总结成要点' })
  assert.equal(noMatch.handled, false)
  ctx._dispose()
})

test('live: sky_status / sky_snapshot / sky_do(列出窗口)（仅 Windows）', { skip: !isWin, timeout: 90000 }, async () => {
  const ctx = mockCtx()
  apply(ctx)
  try {
    const status = await ctx._tools.get('sky_status').execute({})
    assert.equal(status.ok, true, status.error)
    assert.ok(status.windows > 0)
    const snap = await ctx._tools.get('sky_snapshot').execute({ maxElements: 10, maxDepth: 3 })
    assert.equal(snap.ok, true, snap.error)
    assert.ok(snap.window && typeof snap.window.title === 'string')
    assert.match(ctx._tools.get('sky_snapshot').output.render({}, snap)[0].text, /窗口：/)
    const list = await ctx._tools.get('sky_do').execute({ command: '列出窗口' })
    assert.equal(list.ok, true)
    assert.equal(list.op, 'list')
    assert.match(ctx._tools.get('sky_do').output.render({}, list)[0].text, /顶层窗口/)
  } finally {
    ctx._dispose()
  }
})